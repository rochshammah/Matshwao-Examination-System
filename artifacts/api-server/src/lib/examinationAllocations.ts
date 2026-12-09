import { and, eq, inArray } from "drizzle-orm";
import {
  classesTable,
  db,
  examinationClassesTable,
  examinationsTable,
  examinationTeacherAllocationsTable,
  membershipsTable,
  standardsTable,
  usersTable,
} from "@workspace/db";
import { ExaminationError } from "./examinationErrors";
import {
  createExaminationNotifications,
  deadlineText,
  userNames,
} from "./examinationNotifications";
import { lockExamination, writeAudit, type Transaction } from "./examinationService";
import { decideMarkEntryAccess, getExaminationPhase } from "./examinationWindow";

/**
 * Examination allocation rules (school rules, enforced here and by the
 * database where possible):
 *
 * 1. Allocations are per examination and per CLASS, never per subject. The
 *    allocated teacher covers every student and every configured subject of
 *    that class. They are separate from ordinary teaching assignments.
 * 2. Only an active `teacher` member of the same school can be allocated, and
 *    their account must be active. HODs are read-only and Super Teachers
 *    manage allocations rather than receive them.
 * 3. The class must be active and take part in the examination.
 * 4. A class has exactly one allocated teacher per examination (unique on
 *    examination + class). Allocating a class that already has a different
 *    teacher is a conflict; use "change" to hand it over.
 * 5. A teacher may be allocated to any number of classes.
 * 6. Archived examinations cannot be re-allocated.
 */

async function requireAllocatableTeacher(
  tx: Transaction,
  schoolId: string,
  teacherUserId: string,
) {
  const [teacher] = await tx
    .select({
      id: usersTable.id,
      fullName: usersTable.fullName,
      status: usersTable.status,
      role: membershipsTable.role,
      isActive: membershipsTable.isActive,
    })
    .from(usersTable)
    .innerJoin(
      membershipsTable,
      and(
        eq(membershipsTable.userId, usersTable.id),
        eq(membershipsTable.schoolId, schoolId),
      ),
    )
    .where(eq(usersTable.id, teacherUserId))
    .limit(1);
  if (!teacher) {
    throw new ExaminationError(
      "validation",
      "That person is not a member of this school.",
    );
  }
  if (teacher.role !== "teacher") {
    throw new ExaminationError(
      "validation",
      "Only teachers can be allocated to classes for an examination.",
    );
  }
  if (!teacher.isActive || teacher.status !== "active") {
    throw new ExaminationError(
      "validation",
      "That teacher's account or school access is not active.",
    );
  }
  return teacher;
}

async function classLabels(tx: Transaction, classIds: readonly string[]) {
  if (classIds.length === 0) return new Map<string, string>();
  const rows = await tx
    .select({
      id: classesTable.id,
      code: classesTable.code,
      number: standardsTable.number,
    })
    .from(classesTable)
    .innerJoin(standardsTable, eq(classesTable.standardId, standardsTable.id))
    .where(inArray(classesTable.id, [...classIds]));
  return new Map(rows.map((row) => [row.id, `Standard ${row.number}${row.code}`]));
}

function assertAllocationsOpenForChange(exam: { status: string }) {
  if (exam.status === "archived") {
    throw new ExaminationError(
      "conflict",
      "Allocations cannot be changed for an archived examination.",
    );
  }
}

function allocationMessage(
  examName: string,
  labels: string[],
  exam: { markEntryOpensAt: Date | null; markEntryClosesAt: Date | null },
  timeZone: string,
) {
  const window =
    exam.markEntryOpensAt && exam.markEntryClosesAt
      ? ` Mark entry opens on ${deadlineText(exam.markEntryOpensAt, timeZone)} and closes on ${deadlineText(exam.markEntryClosesAt, timeZone)}.`
      : "";
  return `You have been allocated to ${labels.join(", ")} for ${examName}. You can enter marks for every student and subject in ${labels.length === 1 ? "this class" : "these classes"}.${window}`;
}

export async function allocateTeacherToClasses(input: {
  schoolId: string;
  examinationId: string;
  actorUserId: string;
  teacherUserId: string;
  classIds: string[];
}) {
  const classIds = [...new Set(input.classIds)];
  if (classIds.length === 0) {
    throw new ExaminationError("validation", "Choose at least one class.");
  }
  return db.transaction(async (tx) => {
    const exam = await lockExamination(tx, input.schoolId, input.examinationId);
    assertAllocationsOpenForChange(exam);
    const teacher = await requireAllocatableTeacher(
      tx,
      input.schoolId,
      input.teacherUserId,
    );

    const participating = await tx
      .select({ classId: examinationClassesTable.classId })
      .from(examinationClassesTable)
      .where(
        and(
          eq(examinationClassesTable.examinationId, exam.id),
          inArray(examinationClassesTable.classId, classIds),
        ),
      );
    const participatingIds = new Set(participating.map((row) => row.classId));
    const labels = await classLabels(tx, classIds);
    const outside = classIds.filter((id) => !participatingIds.has(id));
    if (outside.length > 0) {
      throw new ExaminationError(
        "validation",
        `These classes do not take part in this examination: ${outside.map((id) => labels.get(id) ?? "unknown class").join(", ")}.`,
      );
    }

    const existing = await tx
      .select({
        classId: examinationTeacherAllocationsTable.classId,
        teacherUserId: examinationTeacherAllocationsTable.teacherUserId,
      })
      .from(examinationTeacherAllocationsTable)
      .where(
        and(
          eq(examinationTeacherAllocationsTable.examinationId, exam.id),
          inArray(examinationTeacherAllocationsTable.classId, classIds),
        ),
      );
    const conflicts = existing.filter(
      (row) => row.teacherUserId !== teacher.id,
    );
    if (conflicts.length > 0) {
      const names = await userNames(
        tx,
        conflicts.map((row) => row.teacherUserId),
      );
      throw new ExaminationError(
        "conflict",
        `Already allocated: ${conflicts
          .map(
            (row) =>
              `${labels.get(row.classId) ?? "a class"} (${names.get(row.teacherUserId) ?? "another teacher"})`,
          )
          .join(", ")}. Change the existing allocation instead.`,
        { classIds: conflicts.map((row) => row.classId) },
      );
    }
    const alreadyMine = new Set(existing.map((row) => row.classId));
    const toCreate = classIds.filter((id) => !alreadyMine.has(id));
    if (toCreate.length === 0) return { created: [], unchanged: classIds };

    const created = await tx
      .insert(examinationTeacherAllocationsTable)
      .values(
        toCreate.map((classId) => ({
          schoolId: input.schoolId,
          academicYearId: exam.academicYearId,
          examinationId: exam.id,
          classId,
          teacherUserId: teacher.id,
          assignedByUserId: input.actorUserId,
        })),
      )
      .returning();

    for (const allocation of created) {
      await writeAudit(tx, {
        actorUserId: input.actorUserId,
        schoolId: input.schoolId,
        action: "examination_allocation.created",
        targetType: "examination_allocation",
        targetId: allocation.id,
        targetName: `${exam.name} · ${labels.get(allocation.classId) ?? ""} · ${teacher.fullName}`,
        metadata: {
          examinationId: exam.id,
          classId: allocation.classId,
          teacherUserId: teacher.id,
        },
      });
    }
    const createdLabels = created.map(
      (allocation) => labels.get(allocation.classId) ?? "a class",
    );
    await createExaminationNotifications(tx, {
      examinationId: exam.id,
      userIds: [teacher.id],
      kind: "examination.allocated",
      title: `Examination allocation: ${exam.name}`,
      body: allocationMessage(exam.name, createdLabels, exam, exam.timezone),
    });
    return {
      created,
      unchanged: classIds.filter((id) => alreadyMine.has(id)),
    };
  });
}

export async function changeAllocationTeacher(input: {
  schoolId: string;
  examinationId: string;
  allocationId: string;
  actorUserId: string;
  teacherUserId: string;
}) {
  return db.transaction(async (tx) => {
    const exam = await lockExamination(tx, input.schoolId, input.examinationId);
    assertAllocationsOpenForChange(exam);
    const [allocation] = await tx
      .select()
      .from(examinationTeacherAllocationsTable)
      .where(
        and(
          eq(examinationTeacherAllocationsTable.id, input.allocationId),
          eq(examinationTeacherAllocationsTable.examinationId, exam.id),
          eq(examinationTeacherAllocationsTable.schoolId, input.schoolId),
        ),
      )
      .for("update")
      .limit(1);
    if (!allocation) {
      throw new ExaminationError("not_found", "Allocation not found.");
    }
    if (allocation.teacherUserId === input.teacherUserId) {
      throw new ExaminationError(
        "validation",
        "That teacher is already allocated to this class.",
      );
    }
    const teacher = await requireAllocatableTeacher(
      tx,
      input.schoolId,
      input.teacherUserId,
    );
    const [updated] = await tx
      .update(examinationTeacherAllocationsTable)
      .set({
        teacherUserId: teacher.id,
        assignedByUserId: input.actorUserId,
      })
      .where(eq(examinationTeacherAllocationsTable.id, allocation.id))
      .returning();
    const labels = await classLabels(tx, [allocation.classId]);
    const label = labels.get(allocation.classId) ?? "a class";
    const names = await userNames(tx, [allocation.teacherUserId]);
    await writeAudit(tx, {
      actorUserId: input.actorUserId,
      schoolId: input.schoolId,
      action: "examination_allocation.changed",
      targetType: "examination_allocation",
      targetId: allocation.id,
      targetName: `${exam.name} · ${label} · ${teacher.fullName}`,
      metadata: {
        examinationId: exam.id,
        classId: allocation.classId,
        previousTeacherUserId: allocation.teacherUserId,
        previousTeacherName: names.get(allocation.teacherUserId) ?? null,
        newTeacherUserId: teacher.id,
      },
    });
    await createExaminationNotifications(tx, {
      examinationId: exam.id,
      userIds: [teacher.id],
      kind: "examination.allocated",
      title: `Examination allocation: ${exam.name}`,
      body: allocationMessage(exam.name, [label], exam, exam.timezone),
    });
    await createExaminationNotifications(tx, {
      examinationId: exam.id,
      userIds: [allocation.teacherUserId],
      kind: "examination.allocation_changed",
      title: `Allocation changed: ${exam.name}`,
      body: `You are no longer allocated to ${label} for ${exam.name}.`,
    });
    return updated!;
  });
}

export async function removeAllocation(input: {
  schoolId: string;
  examinationId: string;
  allocationId: string;
  actorUserId: string;
}) {
  return db.transaction(async (tx) => {
    const exam = await lockExamination(tx, input.schoolId, input.examinationId);
    assertAllocationsOpenForChange(exam);
    const [allocation] = await tx
      .select()
      .from(examinationTeacherAllocationsTable)
      .where(
        and(
          eq(examinationTeacherAllocationsTable.id, input.allocationId),
          eq(examinationTeacherAllocationsTable.examinationId, exam.id),
          eq(examinationTeacherAllocationsTable.schoolId, input.schoolId),
        ),
      )
      .for("update")
      .limit(1);
    if (!allocation) {
      throw new ExaminationError("not_found", "Allocation not found.");
    }
    await tx
      .delete(examinationTeacherAllocationsTable)
      .where(eq(examinationTeacherAllocationsTable.id, allocation.id));
    const labels = await classLabels(tx, [allocation.classId]);
    const label = labels.get(allocation.classId) ?? "a class";
    const names = await userNames(tx, [allocation.teacherUserId]);
    await writeAudit(tx, {
      actorUserId: input.actorUserId,
      schoolId: input.schoolId,
      action: "examination_allocation.removed",
      targetType: "examination_allocation",
      targetId: allocation.id,
      targetName: `${exam.name} · ${label} · ${names.get(allocation.teacherUserId) ?? ""}`,
      metadata: {
        examinationId: exam.id,
        classId: allocation.classId,
        teacherUserId: allocation.teacherUserId,
      },
    });
    await createExaminationNotifications(tx, {
      examinationId: exam.id,
      userIds: [allocation.teacherUserId],
      kind: "examination.allocation_removed",
      title: `Allocation removed: ${exam.name}`,
      body: `You are no longer allocated to ${label} for ${exam.name}.`,
    });
    return allocation;
  });
}

/**
 * Backend gate for teacher mark entry. Marks-writing endpoints must call this
 * before touching any mark. It evaluates the window at the time of the request
 * (no cached or client-supplied state), so entry locks automatically at the
 * closing time and unlocks when a Super Teacher extends or reopens.
 */
export async function authorizeMarkEntry(input: {
  schoolId: string;
  examinationId: string;
  classId: string;
  userId: string;
  now?: Date;
}) {
  const now = input.now ?? new Date();
  const [exam] = await db
    .select()
    .from(examinationsTable)
    .where(
      and(
        eq(examinationsTable.id, input.examinationId),
        eq(examinationsTable.schoolId, input.schoolId),
      ),
    )
    .limit(1);
  if (!exam) throw new ExaminationError("not_found", "Examination not found.");

  const [participates] = await db
    .select({ id: examinationClassesTable.id })
    .from(examinationClassesTable)
    .where(
      and(
        eq(examinationClassesTable.examinationId, exam.id),
        eq(examinationClassesTable.classId, input.classId),
      ),
    )
    .limit(1);
  const [allocation] = await db
    .select({ id: examinationTeacherAllocationsTable.id })
    .from(examinationTeacherAllocationsTable)
    .innerJoin(
      membershipsTable,
      and(
        eq(membershipsTable.userId, examinationTeacherAllocationsTable.teacherUserId),
        eq(membershipsTable.schoolId, input.schoolId),
        eq(membershipsTable.role, "teacher"),
        eq(membershipsTable.isActive, true),
      ),
    )
    .where(
      and(
        eq(examinationTeacherAllocationsTable.examinationId, exam.id),
        eq(examinationTeacherAllocationsTable.classId, input.classId),
        eq(examinationTeacherAllocationsTable.teacherUserId, input.userId),
      ),
    )
    .limit(1);

  const phase = getExaminationPhase(exam, now);
  const decision = decideMarkEntryAccess({
    phase,
    classParticipates: Boolean(participates),
    isAllocatedTeacher: Boolean(allocation),
  });
  return { decision, exam };
}
