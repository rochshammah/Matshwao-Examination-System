import { and, asc, eq, inArray } from "drizzle-orm";
import {
  academicYearsTable,
  auditLogsTable,
  classesTable,
  db,
  standardsTable,
  studentClassTransfersTable,
  studentEnrollmentsTable,
  studentsTable,
} from "@workspace/db";
import type {
  enrollmentProgressionEnum,
  enrollmentStatusEnum,
} from "@workspace/db";
import { allocateStudentNumber } from "./studentMatching";
import {
  getStudentHistory,
  serializeEnrollment,
  serializeStudent,
} from "./studentQueries";

type StudentExecutor = Pick<typeof db, "insert" | "select" | "update">;
type StudentStatus = "active" | "inactive" | "transferred_out" | "withdrawn" | "completed";
type EnrollmentStatus = (typeof enrollmentStatusEnum.enumValues)[number];
type EnrollmentProgression =
  (typeof enrollmentProgressionEnum.enumValues)[number];
type ProgressionAction =
  | "promote"
  | "repeat"
  | "withdraw"
  | "transfer_out"
  | "complete";

export class StudentLifecycleError extends Error {
  constructor(
    message: string,
    readonly statusCode: 400 | 404 | 409 = 400,
  ) {
    super(message);
    this.name = "StudentLifecycleError";
  }
}

function yearDatesContain(
  date: string,
  startsOn: string,
  endsOn: string,
): boolean {
  return date >= startsOn && date <= endsOn;
}

async function getSchoolYear(
  executor: StudentExecutor,
  schoolId: string,
  academicYearId: string,
) {
  const [year] = await executor
    .select()
    .from(academicYearsTable)
    .where(
      and(
        eq(academicYearsTable.id, academicYearId),
        eq(academicYearsTable.schoolId, schoolId),
      ),
    )
    .limit(1);
  if (!year) {
    throw new StudentLifecycleError(
      "Choose an academic year belonging to this school.",
      400,
    );
  }
  return year;
}

async function getActiveClass(
  executor: StudentExecutor,
  schoolId: string,
  classId: string,
) {
  const [schoolClass] = await executor
    .select({
      id: classesTable.id,
      standardId: standardsTable.id,
      standardNumber: standardsTable.number,
      code: classesTable.code,
      isActive: classesTable.isActive,
    })
    .from(classesTable)
    .innerJoin(standardsTable, eq(classesTable.standardId, standardsTable.id))
    .where(
      and(
        eq(classesTable.id, classId),
        eq(standardsTable.schoolId, schoolId),
      ),
    )
    .limit(1);
  if (!schoolClass || !schoolClass.isActive) {
    throw new StudentLifecycleError(
      "Choose a class that is active for this school.",
      400,
    );
  }
  return schoolClass;
}

export async function createStudentWithEnrollment(input: {
  schoolId: string;
  actorUserId: string;
  studentNumber?: string | null;
  fullName: string;
  gender: "female" | "male" | "other" | "not_specified";
  dateOfBirth?: string | null;
  guardianName?: string | null;
  guardianContact?: string | null;
  guardianRelationship?: string | null;
  academicYearId: string;
  standardId: string;
  classId: string;
  enrolledOn: string;
}) {
  const studentId = await db.transaction(async (tx) => {
    const year = await getSchoolYear(tx, input.schoolId, input.academicYearId);
    if (year.status !== "active") {
      throw new StudentLifecycleError(
        "New students must be enrolled in the active academic year.",
      );
    }
    if (!yearDatesContain(input.enrolledOn, year.startsOn, year.endsOn)) {
      throw new StudentLifecycleError(
        "The enrolment date must fall within the selected academic year.",
      );
    }
    const schoolClass = await getActiveClass(tx, input.schoolId, input.classId);
    if (schoolClass.standardId !== input.standardId) {
      throw new StudentLifecycleError(
        "The selected class does not belong to the chosen standard.",
      );
    }

    const studentNumber =
      input.studentNumber?.trim() ||
      (await allocateStudentNumber(tx, input.schoolId));
    const [student] = await tx
      .insert(studentsTable)
      .values({
        schoolId: input.schoolId,
        studentNumber,
        fullName: input.fullName.trim(),
        gender: input.gender,
        dateOfBirth: input.dateOfBirth ?? null,
        guardianName: input.guardianName?.trim() || null,
        guardianContact: input.guardianContact?.trim() || null,
        guardianRelationship: input.guardianRelationship?.trim() || null,
        status: "active",
        createdByUserId: input.actorUserId,
      })
      .returning();
    if (!student) throw new Error("Student profile was not created.");

    await tx.insert(studentEnrollmentsTable).values({
      schoolId: input.schoolId,
      studentId: student.id,
      academicYearId: input.academicYearId,
      standardId: schoolClass.standardId,
      classId: schoolClass.id,
      status: "active",
      progression: "initial",
      enrolledOn: input.enrolledOn,
      createdByUserId: input.actorUserId,
    });
    await tx.insert(auditLogsTable).values({
      actorUserId: input.actorUserId,
      schoolId: input.schoolId,
      action: "student.created",
      targetType: "student",
      targetId: student.id,
      targetName: student.studentNumber,
      metadata: { initialAcademicYearId: input.academicYearId },
    });
    return student.id;
  });

  const history = await getStudentHistory(input.schoolId, studentId, undefined, {
    includeUnpublishedResults: true,
  });
  if (!history) throw new Error("Created student profile could not be loaded.");
  return history;
}

export async function updateStudentProfile(input: {
  schoolId: string;
  studentId: string;
  actorUserId: string;
  fullName: string;
  gender: "female" | "male" | "other" | "not_specified";
  dateOfBirth?: string | null;
  guardianName?: string | null;
  guardianContact?: string | null;
  guardianRelationship?: string | null;
  status: "active" | "inactive";
}) {
  const [student] = await db
    .select()
    .from(studentsTable)
    .where(
      and(
        eq(studentsTable.id, input.studentId),
        eq(studentsTable.schoolId, input.schoolId),
      ),
    )
    .limit(1);
  if (!student) {
    throw new StudentLifecycleError("Student not found.", 404);
  }
  const hasTerminalOutcome =
    student.status === "transferred_out" ||
    student.status === "withdrawn" ||
    student.status === "completed";

  const [updated] = await db
    .update(studentsTable)
    .set({
      fullName: input.fullName.trim(),
      gender: input.gender,
      dateOfBirth: input.dateOfBirth ?? null,
      guardianName: input.guardianName?.trim() || null,
      guardianContact: input.guardianContact?.trim() || null,
      guardianRelationship: input.guardianRelationship?.trim() || null,
      status: hasTerminalOutcome ? student.status : input.status,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(studentsTable.id, input.studentId),
        eq(studentsTable.schoolId, input.schoolId),
      ),
    )
    .returning();
  if (!updated) throw new StudentLifecycleError("Student not found.", 404);

  await db.insert(auditLogsTable).values({
    actorUserId: input.actorUserId,
    schoolId: input.schoolId,
    action: "student.updated",
    targetType: "student",
    targetId: updated.id,
    targetName: updated.studentNumber,
  });
  return serializeStudent(updated);
}

export async function transferStudentClass(input: {
  schoolId: string;
  studentId: string;
  actorUserId: string;
  academicYearId: string;
  classId: string;
  effectiveOn: string;
  reason?: string | null;
}) {
  await db.transaction(async (tx) => {
    const year = await getSchoolYear(tx, input.schoolId, input.academicYearId);
    if (!yearDatesContain(input.effectiveOn, year.startsOn, year.endsOn)) {
      throw new StudentLifecycleError(
        "The transfer date must fall within the selected academic year.",
      );
    }
    const [student] = await tx
      .select({ id: studentsTable.id, studentNumber: studentsTable.studentNumber })
      .from(studentsTable)
      .where(
        and(
          eq(studentsTable.id, input.studentId),
          eq(studentsTable.schoolId, input.schoolId),
          eq(studentsTable.status, "active"),
        ),
      )
      .limit(1);
    if (!student) throw new StudentLifecycleError("Student not found.", 404);

    const [enrollment] = await tx
      .select({
        id: studentEnrollmentsTable.id,
        standardId: studentEnrollmentsTable.standardId,
        classId: studentEnrollmentsTable.classId,
      })
      .from(studentEnrollmentsTable)
      .where(
        and(
          eq(studentEnrollmentsTable.schoolId, input.schoolId),
          eq(studentEnrollmentsTable.studentId, input.studentId),
          eq(studentEnrollmentsTable.academicYearId, input.academicYearId),
          eq(studentEnrollmentsTable.status, "active"),
        ),
      )
      .limit(1);
    if (!enrollment) {
      throw new StudentLifecycleError(
        "The student has no active enrolment in this academic year.",
      );
    }
    const destination = await getActiveClass(tx, input.schoolId, input.classId);
    if (destination.standardId !== enrollment.standardId) {
      throw new StudentLifecycleError(
        "A class transfer must stay within the student's current standard. Use promotion management to change standards.",
      );
    }
    if (destination.id === enrollment.classId) {
      throw new StudentLifecycleError(
        "Choose a different class to record a transfer.",
      );
    }

    await tx
      .update(studentEnrollmentsTable)
      .set({ classId: destination.id, updatedAt: new Date() })
      .where(eq(studentEnrollmentsTable.id, enrollment.id));
    await tx.insert(studentClassTransfersTable).values({
      schoolId: input.schoolId,
      studentId: input.studentId,
      enrollmentId: enrollment.id,
      academicYearId: input.academicYearId,
      previousStandardId: enrollment.standardId,
      previousClassId: enrollment.classId,
      newStandardId: destination.standardId,
      newClassId: destination.id,
      effectiveOn: input.effectiveOn,
      reason: input.reason?.trim() || null,
      changedByUserId: input.actorUserId,
    });
    await tx.insert(auditLogsTable).values({
      actorUserId: input.actorUserId,
      schoolId: input.schoolId,
      action: "student.class_transferred",
      targetType: "student",
      targetId: input.studentId,
      targetName: student.studentNumber,
      metadata: {
        academicYearId: input.academicYearId,
        previousClassId: enrollment.classId,
        newClassId: destination.id,
        effectiveOn: input.effectiveOn,
      },
    });
  });

  const history = await getStudentHistory(input.schoolId, input.studentId, undefined, {
    includeUnpublishedResults: true,
  });
  if (!history) throw new StudentLifecycleError("Student not found.", 404);
  return history;
}

async function loadPromotionYears(
  executor: StudentExecutor,
  schoolId: string,
  sourceAcademicYearId: string,
  targetAcademicYearId: string,
) {
  const [sourceYear, targetYear] = await Promise.all([
    getSchoolYear(executor, schoolId, sourceAcademicYearId),
    getSchoolYear(executor, schoolId, targetAcademicYearId),
  ]);
  if (sourceYear.id === targetYear.id || targetYear.startsOn <= sourceYear.startsOn) {
    throw new StudentLifecycleError(
      "Choose a later academic year for the progression target.",
    );
  }
  return { sourceYear, targetYear };
}

export async function getStudentPromotionPreview(input: {
  schoolId: string;
  sourceAcademicYearId: string;
  targetAcademicYearId: string;
}) {
  const { sourceYear, targetYear } = await loadPromotionYears(
    db,
    input.schoolId,
    input.sourceAcademicYearId,
    input.targetAcademicYearId,
  );
  const sourceRows = await db
    .select({
      student: studentsTable,
      enrollmentId: studentEnrollmentsTable.id,
      standardId: standardsTable.id,
      standardNumber: standardsTable.number,
      classId: classesTable.id,
      classCode: classesTable.code,
      enrolledOn: studentEnrollmentsTable.enrolledOn,
      notes: studentEnrollmentsTable.notes,
      status: studentEnrollmentsTable.status,
      progression: studentEnrollmentsTable.progression,
    })
    .from(studentEnrollmentsTable)
    .innerJoin(studentsTable, eq(studentEnrollmentsTable.studentId, studentsTable.id))
    .innerJoin(standardsTable, eq(studentEnrollmentsTable.standardId, standardsTable.id))
    .innerJoin(classesTable, eq(studentEnrollmentsTable.classId, classesTable.id))
    .where(
      and(
        eq(studentEnrollmentsTable.schoolId, input.schoolId),
        eq(studentEnrollmentsTable.academicYearId, input.sourceAcademicYearId),
        eq(studentEnrollmentsTable.status, "active"),
        eq(studentsTable.status, "active"),
      ),
    )
    .orderBy(asc(studentsTable.fullName));

  const sourceStudentIds = sourceRows.map((row) => row.student.id);
  const existingTargetRows = sourceStudentIds.length
    ? await db
        .select({ studentId: studentEnrollmentsTable.studentId })
        .from(studentEnrollmentsTable)
        .where(
          and(
            eq(studentEnrollmentsTable.schoolId, input.schoolId),
            eq(studentEnrollmentsTable.academicYearId, input.targetAcademicYearId),
            inArray(studentEnrollmentsTable.studentId, sourceStudentIds),
          ),
        )
    : [];
  const alreadyEnrolled = new Set(
    existingTargetRows.map((row) => row.studentId),
  );
  const eligibleRows = sourceRows.filter(
    (row) => !alreadyEnrolled.has(row.student.id),
  );
  const targetStandards = [
    ...new Set(
      eligibleRows
        .map((row) => row.standardNumber + 1)
        .filter((number) => number <= 7),
    ),
  ];
  const availableClasses =
    targetStandards.length > 0
      ? await db
          .select({
            id: classesTable.id,
            standardId: standardsTable.id,
            standardNumber: standardsTable.number,
            code: classesTable.code,
          })
          .from(classesTable)
          .innerJoin(
            standardsTable,
            eq(classesTable.standardId, standardsTable.id),
          )
          .where(
            and(
              eq(standardsTable.schoolId, input.schoolId),
              eq(classesTable.isActive, true),
              inArray(standardsTable.number, targetStandards),
            ),
          )
          .orderBy(asc(standardsTable.number), asc(classesTable.code))
      : [];

  return {
    sourceAcademicYearId: sourceYear.id,
    sourceAcademicYearName: sourceYear.name,
    targetAcademicYearId: targetYear.id,
    targetAcademicYearName: targetYear.name,
    alreadyEnrolledCount: existingTargetRows.length,
    students: eligibleRows.map((row) => {
      const standardSettings = availableClasses.filter(
        (classItem) => classItem.standardNumber === row.standardNumber + 1,
      );
      return {
        student: serializeStudent(row.student),
        enrollment: serializeEnrollment({
          id: row.enrollmentId,
          academicYearId: sourceYear.id,
          academicYearName: sourceYear.name,
          startsOn: sourceYear.startsOn,
          endsOn: sourceYear.endsOn,
          standardId: row.standardId,
          standardNumber: row.standardNumber,
          classId: row.classId,
          classCode: row.classCode,
          status: row.status,
          progression: row.progression,
          enrolledOn: row.enrolledOn,
          notes: row.notes,
        }),
        suggestedOutcome: row.standardNumber === 7 ? "complete" : "promote",
        targetStandardNumber:
          row.standardNumber === 7 ? null : row.standardNumber + 1,
        availableClasses: standardSettings,
      };
    }),
  };
}

export async function confirmStudentProgression(input: {
  schoolId: string;
  actorUserId: string;
  sourceAcademicYearId: string;
  targetAcademicYearId: string;
  decisions: Array<{
    studentId: string;
    action: ProgressionAction;
    targetClassId?: string | null;
    reason?: string | null;
  }>;
}) {
  const duplicateIds = new Set<string>();
  for (const decision of input.decisions) {
    if (duplicateIds.has(decision.studentId)) {
      throw new StudentLifecycleError(
        "Each student can only appear once in a progression batch.",
      );
    }
    duplicateIds.add(decision.studentId);
  }

  return db.transaction(async (tx) => {
    const { sourceYear, targetYear } = await loadPromotionYears(
      tx,
      input.schoolId,
      input.sourceAcademicYearId,
      input.targetAcademicYearId,
    );
    const resultItems: Array<{
      studentId: string;
      studentNumber: string;
      fullName: string;
      action: ProgressionAction;
      newEnrollmentId: string | null;
    }> = [];
    let enrolledCount = 0;
    let completedCount = 0;
    let withdrawnCount = 0;
    let transferredOutCount = 0;

    for (const decision of input.decisions) {
      const [row] = await tx
        .select({
          studentId: studentsTable.id,
          studentNumber: studentsTable.studentNumber,
          fullName: studentsTable.fullName,
          studentStatus: studentsTable.status,
          enrollmentId: studentEnrollmentsTable.id,
          standardId: standardsTable.id,
          standardNumber: standardsTable.number,
        })
        .from(studentEnrollmentsTable)
        .innerJoin(studentsTable, eq(studentEnrollmentsTable.studentId, studentsTable.id))
        .innerJoin(standardsTable, eq(studentEnrollmentsTable.standardId, standardsTable.id))
        .where(
          and(
            eq(studentEnrollmentsTable.schoolId, input.schoolId),
            eq(studentEnrollmentsTable.academicYearId, input.sourceAcademicYearId),
            eq(studentEnrollmentsTable.studentId, decision.studentId),
            eq(studentEnrollmentsTable.status, "active"),
            eq(studentsTable.status, "active"),
            eq(studentsTable.schoolId, input.schoolId),
            eq(standardsTable.schoolId, input.schoolId),
          ),
        )
        .limit(1);
      if (!row) {
        throw new StudentLifecycleError(
          "A selected student no longer has an active enrolment in the source year.",
          409,
        );
      }

      const [existingTarget] = await tx
        .select({ id: studentEnrollmentsTable.id })
        .from(studentEnrollmentsTable)
        .where(
          and(
            eq(studentEnrollmentsTable.schoolId, input.schoolId),
            eq(studentEnrollmentsTable.studentId, decision.studentId),
            eq(studentEnrollmentsTable.academicYearId, input.targetAcademicYearId),
          ),
        )
        .limit(1);
      if (existingTarget) {
        throw new StudentLifecycleError(
          `${row.studentNumber} already has an enrolment in ${targetYear.name}.`,
          409,
        );
      }

      const shouldEnroll = decision.action === "promote" || decision.action === "repeat";
      let newEnrollmentId: string | null = null;
      let newStudentStatus: StudentStatus = "active";
      let oldEnrollmentStatus: EnrollmentStatus = "completed";
      let newStandardId: string | null = null;
      let progression: EnrollmentProgression | null = null;

      if (decision.action === "promote") {
        if (row.standardNumber >= 7) {
          throw new StudentLifecycleError(
            "Standard 7 students cannot be promoted beyond Standard 7; record completion instead.",
          );
        }
        progression = "promoted";
        const destination = decision.targetClassId
          ? await getActiveClass(tx, input.schoolId, decision.targetClassId)
          : null;
        if (!destination || destination.standardNumber !== row.standardNumber + 1) {
          throw new StudentLifecycleError(
            `Choose an active Standard ${row.standardNumber + 1} class for ${row.studentNumber}.`,
          );
        }
        newStandardId = destination.standardId;
        const [enrollment] = await tx
          .insert(studentEnrollmentsTable)
          .values({
            schoolId: input.schoolId,
            studentId: row.studentId,
            academicYearId: targetYear.id,
            standardId: destination.standardId,
            classId: destination.id,
            status: "active",
            progression,
            enrolledOn: targetYear.startsOn,
            createdByUserId: input.actorUserId,
            notes: decision.reason?.trim() || null,
          })
          .returning({ id: studentEnrollmentsTable.id });
        newEnrollmentId = enrollment?.id ?? null;
      } else if (decision.action === "repeat") {
        progression = "repeated";
        const destination = decision.targetClassId
          ? await getActiveClass(tx, input.schoolId, decision.targetClassId)
          : null;
        if (!destination || destination.standardId !== row.standardId) {
          throw new StudentLifecycleError(
            `Choose an active Standard ${row.standardNumber} class for ${row.studentNumber} to repeat.`,
          );
        }
        newStandardId = destination.standardId;
        const [enrollment] = await tx
          .insert(studentEnrollmentsTable)
          .values({
            schoolId: input.schoolId,
            studentId: row.studentId,
            academicYearId: targetYear.id,
            standardId: destination.standardId,
            classId: destination.id,
            status: "active",
            progression,
            enrolledOn: targetYear.startsOn,
            createdByUserId: input.actorUserId,
            notes: decision.reason?.trim() || null,
          })
          .returning({ id: studentEnrollmentsTable.id });
        newEnrollmentId = enrollment?.id ?? null;
      } else if (decision.action === "complete") {
        if (row.standardNumber !== 7) {
          throw new StudentLifecycleError(
            "Only Standard 7 students can be recorded as completed.",
          );
        }
        newStudentStatus = "completed";
        completedCount += 1;
      } else if (decision.action === "withdraw") {
        newStudentStatus = "withdrawn";
        oldEnrollmentStatus = "withdrawn";
        withdrawnCount += 1;
      } else {
        newStudentStatus = "transferred_out";
        oldEnrollmentStatus = "transferred_out";
        transferredOutCount += 1;
      }

      await tx
        .update(studentEnrollmentsTable)
        .set({ status: oldEnrollmentStatus, updatedAt: new Date() })
        .where(eq(studentEnrollmentsTable.id, row.enrollmentId));
      await tx
        .update(studentsTable)
        .set({ status: newStudentStatus, updatedAt: new Date() })
        .where(eq(studentsTable.id, row.studentId));
      if (shouldEnroll) enrolledCount += 1;

      await tx.insert(auditLogsTable).values({
        actorUserId: input.actorUserId,
        schoolId: input.schoolId,
        action: `student.${decision.action}`,
        targetType: "student",
        targetId: row.studentId,
        targetName: row.studentNumber,
        metadata: {
          sourceAcademicYearId: sourceYear.id,
          targetAcademicYearId: targetYear.id,
          targetStandardId: newStandardId,
          reason: decision.reason?.trim() || null,
        },
      });
      resultItems.push({
        studentId: row.studentId,
        studentNumber: row.studentNumber,
        fullName: row.fullName,
        action: decision.action,
        newEnrollmentId,
      });
    }

    return {
      processedCount: resultItems.length,
      enrolledCount,
      completedCount,
      withdrawnCount,
      transferredOutCount,
      results: resultItems,
    };
  });
}
