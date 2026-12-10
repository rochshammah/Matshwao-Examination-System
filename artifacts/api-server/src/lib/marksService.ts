import { and, asc, desc, eq, inArray, isNotNull, isNull, ne, sql } from "drizzle-orm";
import {
  academicYearsTable,
  classesTable,
  db,
  examinationClassesTable,
  examinationConfigurationSnapshotsTable,
  examinationMarkAuditsTable,
  examinationsTable,
  examinationTeacherAllocationsTable,
  notificationsTable,
  schoolsTable,
  standardsTable,
  studentEnrollmentsTable,
  studentExamResultsTable,
  studentsTable,
  subjectsTable,
  usersTable,
} from "@workspace/db";
import type { ExaminationConfigurationSnapshot } from "@workspace/db";
import { gradeForMarks } from "./calculationEngine";
import { authorizeMarkEntry } from "./examinationAllocations";
import { ExaminationError } from "./examinationErrors";
import { getExaminationPhase, SCHOOL_TIMEZONE } from "./examinationWindow";
import { numericToMarks, parseMark, type MarkRejectionCode } from "./marksValidation";

export const MAX_ENTRIES_PER_SAVE = 300;

export type ViewerScope = "manager" | "hod" | "teacher";

type Snapshot = ExaminationConfigurationSnapshot;

async function loadClassContext(schoolId: string, examinationId: string, classId: string) {
  const [exam] = await db
    .select({
      exam: examinationsTable,
      yearName: academicYearsTable.name,
      timezone: schoolsTable.timezone,
    })
    .from(examinationsTable)
    .innerJoin(academicYearsTable, eq(examinationsTable.academicYearId, academicYearsTable.id))
    .innerJoin(schoolsTable, eq(examinationsTable.schoolId, schoolsTable.id))
    .where(and(eq(examinationsTable.id, examinationId), eq(examinationsTable.schoolId, schoolId)))
    .limit(1);
  if (!exam) throw new ExaminationError("not_found", "Examination not found.");

  const [cls] = await db
    .select({
      id: classesTable.id,
      code: classesTable.code,
      standardId: standardsTable.id,
      standardNumber: standardsTable.number,
    })
    .from(examinationClassesTable)
    .innerJoin(classesTable, eq(examinationClassesTable.classId, classesTable.id))
    .innerJoin(standardsTable, eq(classesTable.standardId, standardsTable.id))
    .where(
      and(
        eq(examinationClassesTable.examinationId, examinationId),
        eq(examinationClassesTable.classId, classId),
      ),
    )
    .limit(1);
  if (!cls) {
    throw new ExaminationError("not_found", "That class does not take part in this examination.");
  }

  const [snapshotRow] = await db
    .select({ configuration: examinationConfigurationSnapshotsTable.configuration })
    .from(examinationConfigurationSnapshotsTable)
    .where(eq(examinationConfigurationSnapshotsTable.examinationId, examinationId))
    .limit(1);
  if (!snapshotRow) {
    throw new ExaminationError("not_found", "The examination has no configuration snapshot.");
  }
  const snapshot: Snapshot = snapshotRow.configuration;
  const subjects = snapshot.subjects
    .filter((subject) => subject.standardId === cls.standardId)
    .sort((a, b) => a.subjectName.localeCompare(b.subjectName));
  return {
    exam: exam.exam,
    yearName: exam.yearName,
    timezone: exam.timezone || SCHOOL_TIMEZONE,
    cls: { ...cls, label: `Standard ${cls.standardNumber}${cls.code}` },
    snapshot,
    subjects,
  };
}

async function classEnrollments(schoolId: string, academicYearId: string, classId: string) {
  return db
    .select({
      enrollmentId: studentEnrollmentsTable.id,
      studentId: studentsTable.id,
      studentNumber: studentsTable.studentNumber,
      fullName: studentsTable.fullName,
      gender: studentsTable.gender,
    })
    .from(studentEnrollmentsTable)
    .innerJoin(studentsTable, eq(studentEnrollmentsTable.studentId, studentsTable.id))
    .where(
      and(
        eq(studentEnrollmentsTable.schoolId, schoolId),
        eq(studentEnrollmentsTable.classId, classId),
        eq(studentEnrollmentsTable.academicYearId, academicYearId),
        eq(studentEnrollmentsTable.status, "active"),
      ),
    )
    .orderBy(asc(studentsTable.fullName), asc(studentsTable.studentNumber));
}

// ───────────────────────── Marks sheet ─────────────────────────

export async function getMarksSheet(input: {
  schoolId: string;
  examinationId: string;
  classId: string;
  userId: string;
  scope: ViewerScope;
  now?: Date;
}) {
  const now = input.now ?? new Date();
  const ctx = await loadClassContext(input.schoolId, input.examinationId, input.classId);
  const gate = await authorizeMarkEntry({
    schoolId: input.schoolId,
    examinationId: input.examinationId,
    classId: input.classId,
    userId: input.userId,
    now,
  });

  // Teachers only ever see classes allocated to them. Managers and HODs may
  // view any participating class, read-only.
  if (input.scope === "teacher" && !gate.decision.allowed && gate.decision.code === "not_allocated") {
    throw new ExaminationError("forbidden", "You are not allocated to this class for this examination.", {
      code: "not_allocated",
    });
  }

  const students = await classEnrollments(input.schoolId, ctx.exam.academicYearId, input.classId);
  const enrollmentIds = students.map((student) => student.enrollmentId);
  const subjectIds = ctx.subjects.map((subject) => subject.subjectId);

  const entries =
    enrollmentIds.length && subjectIds.length
      ? await db
          .select({
            enrollmentId: studentExamResultsTable.enrollmentId,
            subjectId: studentExamResultsTable.subjectId,
            marks: studentExamResultsTable.marksAwarded,
            version: studentExamResultsTable.version,
            updatedAt: studentExamResultsTable.updatedAt,
            updatedByName: usersTable.fullName,
          })
          .from(studentExamResultsTable)
          .leftJoin(usersTable, eq(studentExamResultsTable.updatedByUserId, usersTable.id))
          .where(
            and(
              eq(studentExamResultsTable.examinationId, input.examinationId),
              inArray(studentExamResultsTable.enrollmentId, enrollmentIds),
              inArray(studentExamResultsTable.subjectId, subjectIds),
            ),
          )
      : [];

  const enteredBySubject = new Map<string, number>();
  for (const entry of entries) {
    if (entry.marks !== null) {
      enteredBySubject.set(entry.subjectId, (enteredBySubject.get(entry.subjectId) ?? 0) + 1);
    }
  }

  const decision = gate.decision;
  const canEdit = input.scope === "teacher" && decision.allowed;
  const phase = getExaminationPhase(ctx.exam, now);
  return {
    examination: {
      id: ctx.exam.id,
      name: ctx.exam.name,
      academicYearName: ctx.yearName,
      status: ctx.exam.status,
      phase,
      markEntryOpensAt: ctx.exam.markEntryOpensAt,
      markEntryClosesAt: ctx.exam.markEntryClosesAt,
      timezone: ctx.timezone,
    },
    class: { classId: ctx.cls.id, label: ctx.cls.label, standardNumber: ctx.cls.standardNumber },
    access: {
      canEdit,
      code: canEdit ? null : decision.allowed ? "read_only" : decision.code,
      message: canEdit
        ? null
        : decision.allowed
          ? "You can view this class but only the allocated teacher can enter marks."
          : decision.message,
    },
    subjects: ctx.subjects.map((subject) => ({
      subjectId: subject.subjectId,
      subjectName: subject.subjectName,
      maximumMarks: subject.maximumMarks,
      isCapa: subject.isCapa,
      includeInOverall: subject.includeInOverall,
      entered: enteredBySubject.get(subject.subjectId) ?? 0,
      expected: students.length,
    })),
    students,
    entries: entries.map((entry) => ({
      enrollmentId: entry.enrollmentId,
      subjectId: entry.subjectId,
      marks: numericToMarks(entry.marks),
      version: entry.version,
      updatedAt: entry.updatedAt,
      updatedByName: entry.updatedByName,
    })),
    serverTime: now,
  };
}

// ───────────────────────── Saving marks ─────────────────────────

export type MarkSaveInput = { enrollmentId: string; marks: number | null; expectedVersion: number | null };

export type MarkSaveOutcome =
  | {
      status: "saved" | "unchanged";
      enrollmentId: string;
      marks: number | null;
      version: number | null;
      updatedAt: Date | null;
    }
  | {
      status: "conflict";
      enrollmentId: string;
      marks: number | null;
      version: number | null;
      updatedAt: Date | null;
      updatedByName: string | null;
      message: string;
    }
  | {
      status: "rejected";
      enrollmentId: string;
      code: MarkRejectionCode | "not_in_class";
      message: string;
    };

/**
 * Saves a batch of marks for one subject of one class.
 *
 * Every rule is enforced here, on the server:
 *  - only the allocated teacher, only inside the open mark-entry window;
 *  - only students actively enrolled in the class, only subjects configured
 *    for the class's standard in this examination's snapshot;
 *  - 0 <= mark <= configured maximum, at most two decimals, numeric only;
 *  - blank (null) stays blank and is never converted to zero.
 *
 * Concurrency: each result row carries a version. A change is applied only if
 * the caller's `expectedVersion` still matches (compare-and-set in SQL), so a
 * stale editor receives `conflict` with the latest value instead of silently
 * overwriting someone else's change. Each applied change writes its audit row
 * in the same transaction.
 *
 * One bad entry never blocks the others; each gets its own outcome.
 */
export async function saveSubjectMarks(input: {
  schoolId: string;
  examinationId: string;
  classId: string;
  subjectId: string;
  userId: string;
  entries: MarkSaveInput[];
  now?: Date;
}): Promise<MarkSaveOutcome[]> {
  const now = input.now ?? new Date();

  // 1. The backend gate. Evaluated against the server clock for this request.
  const gate = await authorizeMarkEntry({
    schoolId: input.schoolId,
    examinationId: input.examinationId,
    classId: input.classId,
    userId: input.userId,
    now,
  });
  if (!gate.decision.allowed) {
    throw new ExaminationError("locked", gate.decision.message, {
      code: gate.decision.code,
      phase: gate.decision.phase,
    });
  }

  if (input.entries.length === 0) return [];
  if (input.entries.length > MAX_ENTRIES_PER_SAVE) {
    throw new ExaminationError(
      "validation",
      `Save at most ${MAX_ENTRIES_PER_SAVE} marks in one request.`,
    );
  }
  const ids = input.entries.map((entry) => entry.enrollmentId);
  if (new Set(ids).size !== ids.length) {
    throw new ExaminationError("validation", "Each student can appear only once in a save request.");
  }

  const ctx = await loadClassContext(input.schoolId, input.examinationId, input.classId);
  const subject = ctx.subjects.find((item) => item.subjectId === input.subjectId);
  if (!subject) {
    throw new ExaminationError(
      "validation",
      "That subject is not part of this examination for this class.",
    );
  }

  const enrolled = await db
    .select({
      enrollmentId: studentEnrollmentsTable.id,
      studentId: studentEnrollmentsTable.studentId,
    })
    .from(studentEnrollmentsTable)
    .where(
      and(
        inArray(studentEnrollmentsTable.id, ids),
        eq(studentEnrollmentsTable.schoolId, input.schoolId),
        eq(studentEnrollmentsTable.classId, input.classId),
        eq(studentEnrollmentsTable.academicYearId, ctx.exam.academicYearId),
        eq(studentEnrollmentsTable.status, "active"),
      ),
    );
  const studentByEnrollment = new Map(enrolled.map((row) => [row.enrollmentId, row.studentId]));

  return db.transaction(async (tx) => {
    const outcomes: MarkSaveOutcome[] = [];

    for (const entry of input.entries) {
      const studentId = studentByEnrollment.get(entry.enrollmentId);
      if (!studentId) {
        outcomes.push({
          status: "rejected",
          enrollmentId: entry.enrollmentId,
          code: "not_in_class",
          message: "This student is not enrolled in this class for the examination.",
        });
        continue;
      }
      const parsed = parseMark(entry.marks, subject.maximumMarks);
      if (!parsed.ok) {
        outcomes.push({
          status: "rejected",
          enrollmentId: entry.enrollmentId,
          code: parsed.code,
          message: parsed.message,
        });
        continue;
      }
      const newMarks = parsed.marks;

      const readCurrent = async () => {
        const [row] = await tx
          .select({
            id: studentExamResultsTable.id,
            marks: studentExamResultsTable.marksAwarded,
            version: studentExamResultsTable.version,
            updatedAt: studentExamResultsTable.updatedAt,
            updatedByName: usersTable.fullName,
          })
          .from(studentExamResultsTable)
          .leftJoin(usersTable, eq(studentExamResultsTable.updatedByUserId, usersTable.id))
          .where(
            and(
              eq(studentExamResultsTable.examinationId, input.examinationId),
              eq(studentExamResultsTable.enrollmentId, entry.enrollmentId),
              eq(studentExamResultsTable.subjectId, input.subjectId),
            ),
          )
          .limit(1);
        return row ?? null;
      };
      const conflict = (current: NonNullable<Awaited<ReturnType<typeof readCurrent>>> | null): MarkSaveOutcome => ({
        status: "conflict",
        enrollmentId: entry.enrollmentId,
        marks: current ? numericToMarks(current.marks) : null,
        version: current?.version ?? null,
        updatedAt: current?.updatedAt ?? null,
        updatedByName: current?.updatedByName ?? null,
        message:
          "This mark was changed by someone else after you loaded it. Reload the latest value before changing it.",
      });
      const audit = (values: {
        resultId: string;
        action: "created" | "updated" | "cleared";
        previousMarks: number | null;
        previousVersion: number | null;
        newVersion: number;
      }) =>
        tx.insert(examinationMarkAuditsTable).values({
          schoolId: input.schoolId,
          examinationId: input.examinationId,
          classId: input.classId,
          studentId,
          enrollmentId: entry.enrollmentId,
          subjectId: input.subjectId,
          resultId: values.resultId,
          action: values.action,
          previousMarks: values.previousMarks === null ? null : String(values.previousMarks),
          newMarks: newMarks === null ? null : String(newMarks),
          maximumMarks: String(subject.maximumMarks),
          previousVersion: values.previousVersion,
          newVersion: values.newVersion,
          changedByUserId: input.userId,
          createdAt: now,
        });
      const grade = gradeForMarks(newMarks, subject.maximumMarks, ctx.snapshot.gradeBoundaries) as
        | (typeof studentExamResultsTable.$inferInsert)["grade"]
        | null;

      const current = await readCurrent();

      if (!current) {
        if (newMarks === null) {
          // Blank over blank: nothing to record. No row is created, so blank is never stored as zero.
          outcomes.push({ status: "unchanged", enrollmentId: entry.enrollmentId, marks: null, version: null, updatedAt: null });
          continue;
        }
        if (entry.expectedVersion !== null) {
          outcomes.push(conflict(null));
          continue;
        }
        const [created] = await tx
          .insert(studentExamResultsTable)
          .values({
            schoolId: input.schoolId,
            studentId,
            enrollmentId: entry.enrollmentId,
            academicYearId: ctx.exam.academicYearId,
            examinationId: input.examinationId,
            subjectId: input.subjectId,
            classId: input.classId,
            marksAwarded: String(newMarks),
            grade,
            version: 1,
            recordedAt: now,
            updatedAt: now,
            updatedByUserId: input.userId,
          })
          .onConflictDoNothing({
            target: [
              studentExamResultsTable.examinationId,
              studentExamResultsTable.enrollmentId,
              studentExamResultsTable.subjectId,
            ],
          })
          .returning({ id: studentExamResultsTable.id });
        if (!created) {
          // Someone created it between our read and our insert.
          outcomes.push(conflict(await readCurrent()));
          continue;
        }
        await audit({ resultId: created.id, action: "created", previousMarks: null, previousVersion: null, newVersion: 1 });
        outcomes.push({ status: "saved", enrollmentId: entry.enrollmentId, marks: newMarks, version: 1, updatedAt: now });
        continue;
      }

      const currentMarks = numericToMarks(current.marks);
      if (currentMarks === newMarks) {
        // Same value already stored (including someone else typing the same
        // mark): not a conflict, and nothing to change or audit.
        outcomes.push({
          status: "unchanged",
          enrollmentId: entry.enrollmentId,
          marks: currentMarks,
          version: current.version,
          updatedAt: current.updatedAt,
        });
        continue;
      }
      if (entry.expectedVersion !== current.version) {
        outcomes.push(conflict(current));
        continue;
      }
      const [updated] = await tx
        .update(studentExamResultsTable)
        .set({
          marksAwarded: newMarks === null ? null : String(newMarks),
          grade,
          classId: input.classId,
          version: current.version + 1,
          updatedAt: now,
          updatedByUserId: input.userId,
        })
        .where(
          and(
            eq(studentExamResultsTable.id, current.id),
            eq(studentExamResultsTable.version, current.version),
          ),
        )
        .returning({ id: studentExamResultsTable.id, version: studentExamResultsTable.version });
      if (!updated) {
        outcomes.push(conflict(await readCurrent()));
        continue;
      }
      await audit({
        resultId: updated.id,
        action: newMarks === null ? "cleared" : "updated",
        previousMarks: currentMarks,
        previousVersion: current.version,
        newVersion: updated.version,
      });
      outcomes.push({ status: "saved", enrollmentId: entry.enrollmentId, marks: newMarks, version: updated.version, updatedAt: now });
    }
    return outcomes;
  });
}

// ───────────────────────── Teacher dashboard ─────────────────────────

export async function getTeacherDashboard(input: { schoolId: string; userId: string; now?: Date }) {
  const now = input.now ?? new Date();
  const allocations = await db
    .select({
      examinationId: examinationsTable.id,
      examinationName: examinationsTable.name,
      academicYearId: examinationsTable.academicYearId,
      academicYearName: academicYearsTable.name,
      timezone: schoolsTable.timezone,
      exam: examinationsTable,
      classId: classesTable.id,
      code: classesTable.code,
      standardId: standardsTable.id,
      standardNumber: standardsTable.number,
    })
    .from(examinationTeacherAllocationsTable)
    .innerJoin(examinationsTable, eq(examinationTeacherAllocationsTable.examinationId, examinationsTable.id))
    .innerJoin(academicYearsTable, eq(examinationsTable.academicYearId, academicYearsTable.id))
    .innerJoin(schoolsTable, eq(examinationsTable.schoolId, schoolsTable.id))
    .innerJoin(classesTable, eq(examinationTeacherAllocationsTable.classId, classesTable.id))
    .innerJoin(standardsTable, eq(classesTable.standardId, standardsTable.id))
    .where(
      and(
        eq(examinationTeacherAllocationsTable.schoolId, input.schoolId),
        eq(examinationTeacherAllocationsTable.teacherUserId, input.userId),
        ne(examinationsTable.status, "archived"),
      ),
    )
    .orderBy(desc(examinationsTable.createdAt), asc(standardsTable.number), asc(classesTable.code));

  const examIds = [...new Set(allocations.map((row) => row.examinationId))];
  const classIds = [...new Set(allocations.map((row) => row.classId))];

  const [snapshots, enrolled, entered] = examIds.length
    ? await Promise.all([
        db
          .select({
            examinationId: examinationConfigurationSnapshotsTable.examinationId,
            configuration: examinationConfigurationSnapshotsTable.configuration,
          })
          .from(examinationConfigurationSnapshotsTable)
          .where(inArray(examinationConfigurationSnapshotsTable.examinationId, examIds)),
        db
          .select({
            academicYearId: studentEnrollmentsTable.academicYearId,
            classId: studentEnrollmentsTable.classId,
            total: sql<number>`count(*)::int`,
          })
          .from(studentEnrollmentsTable)
          .where(
            and(
              eq(studentEnrollmentsTable.schoolId, input.schoolId),
              inArray(studentEnrollmentsTable.classId, classIds),
              eq(studentEnrollmentsTable.status, "active"),
            ),
          )
          .groupBy(studentEnrollmentsTable.academicYearId, studentEnrollmentsTable.classId),
        db
          .select({
            examinationId: studentExamResultsTable.examinationId,
            classId: studentEnrollmentsTable.classId,
            subjectId: studentExamResultsTable.subjectId,
            total: sql<number>`count(*)::int`,
          })
          .from(studentExamResultsTable)
          .innerJoin(studentEnrollmentsTable, eq(studentExamResultsTable.enrollmentId, studentEnrollmentsTable.id))
          .where(
            and(
              inArray(studentExamResultsTable.examinationId, examIds),
              inArray(studentEnrollmentsTable.classId, classIds),
              // A blank (NULL) mark is not an entered mark.
              isNotNull(studentExamResultsTable.marksAwarded),
            ),
          )
          .groupBy(
            studentExamResultsTable.examinationId,
            studentEnrollmentsTable.classId,
            studentExamResultsTable.subjectId,
          ),
      ])
    : [[], [], []];

  const snapshotByExam = new Map(snapshots.map((row) => [row.examinationId, row.configuration]));
  const enrolledByKey = new Map(enrolled.map((row) => [`${row.academicYearId}:${row.classId}`, row.total]));
  const enteredByKey = new Map(entered.map((row) => [`${row.examinationId}:${row.classId}:${row.subjectId}`, row.total]));
  const pct = (done: number, total: number) => ({
    entered: done,
    expected: total,
    percent: total > 0 ? Math.min(100, Math.round((done / total) * 100)) : null,
  });

  const examinations = examIds.map((examId) => {
    const rows = allocations.filter((row) => row.examinationId === examId);
    const first = rows[0]!;
    const phase = getExaminationPhase(first.exam, now);
    const snapshot = snapshotByExam.get(examId);
    const classes = rows.map((row) => {
      const studentCount = enrolledByKey.get(`${row.academicYearId}:${row.classId}`) ?? 0;
      const subjects = (snapshot?.subjects ?? [])
        .filter((subject) => subject.standardId === row.standardId)
        .sort((a, b) => a.subjectName.localeCompare(b.subjectName))
        .map((subject) => {
          const done = enteredByKey.get(`${examId}:${row.classId}:${subject.subjectId}`) ?? 0;
          return {
            subjectId: subject.subjectId,
            subjectName: subject.subjectName,
            maximumMarks: subject.maximumMarks,
            entered: done,
            expected: studentCount,
            outstanding: Math.max(0, studentCount - done),
            complete: studentCount > 0 && done >= studentCount,
          };
        });
      const done = subjects.reduce((sum, subject) => sum + subject.entered, 0);
      const total = subjects.reduce((sum, subject) => sum + subject.expected, 0);
      return {
        classId: row.classId,
        label: `Standard ${row.standardNumber}${row.code}`,
        studentCount,
        subjects,
        progress: pct(done, total),
        outstandingMarks: Math.max(0, total - done),
        completedSubjects: subjects.filter((subject) => subject.complete).length,
        totalSubjects: subjects.length,
      };
    });
    const done = classes.reduce((sum, item) => sum + item.progress.entered, 0);
    const total = classes.reduce((sum, item) => sum + item.progress.expected, 0);
    return {
      examinationId: examId,
      name: first.examinationName,
      academicYearName: first.academicYearName,
      status: first.exam.status,
      phase,
      markEntryOpensAt: first.exam.markEntryOpensAt,
      markEntryClosesAt: first.exam.markEntryClosesAt,
      timezone: first.timezone || SCHOOL_TIMEZONE,
      canEnterMarks: phase === "open",
      classes,
      progress: pct(done, total),
    };
  });

  const notifications = await db
    .select()
    .from(notificationsTable)
    .where(and(eq(notificationsTable.userId, input.userId), isNotNull(notificationsTable.examinationId)))
    .orderBy(desc(notificationsTable.createdAt))
    .limit(8);
  const [unread] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(notificationsTable)
    .where(
      and(
        eq(notificationsTable.userId, input.userId),
        isNotNull(notificationsTable.examinationId),
        isNull(notificationsTable.readAt),
      ),
    );

  return {
    examinations,
    notifications: notifications.map((row) => ({
      id: row.id,
      title: row.title,
      body: row.body,
      kind: row.kind,
      examinationId: row.examinationId,
      readAt: row.readAt,
      createdAt: row.createdAt,
    })),
    unreadNotificationCount: unread?.total ?? 0,
  };
}

// ───────────────────────── Audit trail ─────────────────────────

export const MARK_AUDIT_LIMIT = 500;

export async function getMarkAuditTrail(input: { schoolId: string; examinationId: string; classId: string }) {
  const [exam] = await db
    .select({ id: examinationsTable.id })
    .from(examinationsTable)
    .where(and(eq(examinationsTable.id, input.examinationId), eq(examinationsTable.schoolId, input.schoolId)))
    .limit(1);
  if (!exam) throw new ExaminationError("not_found", "Examination not found.");

  const rows = await db
    .select({
      id: examinationMarkAuditsTable.id,
      action: examinationMarkAuditsTable.action,
      studentId: examinationMarkAuditsTable.studentId,
      studentNumber: studentsTable.studentNumber,
      studentName: studentsTable.fullName,
      subjectId: examinationMarkAuditsTable.subjectId,
      subjectName: subjectsTable.name,
      previousMarks: examinationMarkAuditsTable.previousMarks,
      newMarks: examinationMarkAuditsTable.newMarks,
      maximumMarks: examinationMarkAuditsTable.maximumMarks,
      newVersion: examinationMarkAuditsTable.newVersion,
      changedByUserId: examinationMarkAuditsTable.changedByUserId,
      changedByName: usersTable.fullName,
      createdAt: examinationMarkAuditsTable.createdAt,
    })
    .from(examinationMarkAuditsTable)
    .innerJoin(studentsTable, eq(examinationMarkAuditsTable.studentId, studentsTable.id))
    .innerJoin(subjectsTable, eq(examinationMarkAuditsTable.subjectId, subjectsTable.id))
    .innerJoin(usersTable, eq(examinationMarkAuditsTable.changedByUserId, usersTable.id))
    .where(
      and(
        eq(examinationMarkAuditsTable.schoolId, input.schoolId),
        eq(examinationMarkAuditsTable.examinationId, input.examinationId),
        eq(examinationMarkAuditsTable.classId, input.classId),
      ),
    )
    .orderBy(desc(examinationMarkAuditsTable.createdAt), desc(examinationMarkAuditsTable.newVersion))
    .limit(MARK_AUDIT_LIMIT);

  return {
    limit: MARK_AUDIT_LIMIT,
    entries: rows.map((row) => ({
      ...row,
      previousMarks: numericToMarks(row.previousMarks),
      newMarks: numericToMarks(row.newMarks),
      maximumMarks: Number(row.maximumMarks),
    })),
  };
}
