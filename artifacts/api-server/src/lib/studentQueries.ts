import {
  and,
  count,
  desc,
  eq,
  ilike,
  inArray,
  isNotNull,
  or,
} from "drizzle-orm";
import {
  academicYearsTable,
  classesTable,
  db,
  examinationConfigurationSnapshotsTable,
  examinationsTable,
  standardsTable,
  studentClassTransfersTable,
  studentEnrollmentsTable,
  studentExamResultsTable,
  studentsTable,
  subjectsTable,
  usersTable,
} from "@workspace/db";

type StudentReader = Pick<typeof db, "select">;

export function serializeStudent(student: typeof studentsTable.$inferSelect) {
  return {
    id: student.id,
    studentNumber: student.studentNumber,
    fullName: student.fullName,
    gender: student.gender,
    dateOfBirth: student.dateOfBirth,
    guardianName: student.guardianName,
    guardianContact: student.guardianContact,
    guardianRelationship: student.guardianRelationship,
    status: student.status,
    createdAt: student.createdAt.toISOString(),
    updatedAt: student.updatedAt.toISOString(),
  };
}

export function serializeEnrollment(row: {
  id: string;
  academicYearId: string;
  academicYearName: string;
  startsOn: string;
  endsOn: string;
  standardId: string;
  standardNumber: number;
  classId: string;
  classCode: string;
  status: "active" | "completed" | "transferred_out" | "withdrawn";
  progression: "initial" | "promoted" | "repeated";
  enrolledOn: string;
  notes: string | null;
}) {
  return row;
}

export async function getStudentPage(
  input: {
    schoolId: string;
    search?: string;
    academicYearId?: string;
    status?: "active" | "inactive" | "transferred_out" | "withdrawn" | "completed";
    limit: number;
    offset: number;
  },
  executor: StudentReader = db,
) {
  const conditions = [eq(studentsTable.schoolId, input.schoolId)];
  if (input.status) conditions.push(eq(studentsTable.status, input.status));
  const search = input.search?.trim();
  if (search) {
    const pattern = `%${search}%`;
    conditions.push(
      or(
        ilike(studentsTable.fullName, pattern),
        ilike(studentsTable.studentNumber, pattern),
      )!,
    );
  }

  if (input.academicYearId) {
    const yearStudentIds = await executor
      .select({ studentId: studentEnrollmentsTable.studentId })
      .from(studentEnrollmentsTable)
      .where(
        and(
          eq(studentEnrollmentsTable.schoolId, input.schoolId),
          eq(studentEnrollmentsTable.academicYearId, input.academicYearId),
        ),
      );
    const ids = [...new Set(yearStudentIds.map((row) => row.studentId))];
    if (ids.length === 0) {
      return {
        items: [],
        total: 0,
        limit: input.limit,
        offset: input.offset,
      };
    }
    conditions.push(inArray(studentsTable.id, ids));
  }

  const where = and(...conditions);
  const [{ total = 0 } = {}] = await executor
    .select({ total: count() })
    .from(studentsTable)
    .where(where);
  const studentRows = await executor
    .select()
    .from(studentsTable)
    .where(where)
    .orderBy(studentsTable.fullName, studentsTable.studentNumber)
    .limit(input.limit)
    .offset(input.offset);
  if (studentRows.length === 0) {
    return {
      items: [],
      total: Number(total),
      limit: input.limit,
      offset: input.offset,
    };
  }

  const studentIds = studentRows.map((student) => student.id);
  const enrollmentRows = await executor
    .select({
      id: studentEnrollmentsTable.id,
      studentId: studentEnrollmentsTable.studentId,
      academicYearId: academicYearsTable.id,
      academicYearName: academicYearsTable.name,
      startsOn: academicYearsTable.startsOn,
      endsOn: academicYearsTable.endsOn,
      standardId: standardsTable.id,
      standardNumber: standardsTable.number,
      classId: classesTable.id,
      classCode: classesTable.code,
      status: studentEnrollmentsTable.status,
      progression: studentEnrollmentsTable.progression,
      enrolledOn: studentEnrollmentsTable.enrolledOn,
      notes: studentEnrollmentsTable.notes,
    })
    .from(studentEnrollmentsTable)
    .innerJoin(
      academicYearsTable,
      eq(studentEnrollmentsTable.academicYearId, academicYearsTable.id),
    )
    .innerJoin(
      standardsTable,
      eq(studentEnrollmentsTable.standardId, standardsTable.id),
    )
    .innerJoin(classesTable, eq(studentEnrollmentsTable.classId, classesTable.id))
    .where(
      and(
        eq(studentEnrollmentsTable.schoolId, input.schoolId),
        inArray(studentEnrollmentsTable.studentId, studentIds),
        ...(input.academicYearId
          ? [eq(studentEnrollmentsTable.academicYearId, input.academicYearId)]
          : [
              eq(academicYearsTable.status, "active"),
              eq(studentEnrollmentsTable.status, "active"),
            ]),
      ),
    )
    .orderBy(
      desc(academicYearsTable.startsOn),
      desc(studentEnrollmentsTable.enrolledOn),
    );

  const currentEnrollmentByStudent = new Map<
    string,
    ReturnType<typeof serializeEnrollment>
  >();
  for (const row of enrollmentRows) {
    if (!currentEnrollmentByStudent.has(row.studentId)) {
      const { studentId: _studentId, ...enrollment } = row;
      currentEnrollmentByStudent.set(
        row.studentId,
        serializeEnrollment(enrollment),
      );
    }
  }

  return {
    items: studentRows.map((student) => ({
      student: serializeStudent(student),
      currentEnrollment: currentEnrollmentByStudent.get(student.id) ?? null,
    })),
    total: Number(total),
    limit: input.limit,
    offset: input.offset,
  };
}

export async function getStudentHistory(
  schoolId: string,
  studentId: string,
  executor: StudentReader = db,
  options: {
    /**
     * Managers (Super Teachers, platform administrators) may see results of
     * examinations that have not been published. Everyone else only sees
     * published results, so the default is to hide unpublished ones.
     */
    includeUnpublishedResults?: boolean;
  } = {},
) {
  const [student] = await executor
    .select()
    .from(studentsTable)
    .where(
      and(
        eq(studentsTable.schoolId, schoolId),
        eq(studentsTable.id, studentId),
      ),
    )
    .limit(1);
  if (!student) return null;

  const [enrollments, transferRows, resultRows] = await Promise.all([
    executor
      .select({
        id: studentEnrollmentsTable.id,
        academicYearId: academicYearsTable.id,
        academicYearName: academicYearsTable.name,
        startsOn: academicYearsTable.startsOn,
        endsOn: academicYearsTable.endsOn,
        standardId: standardsTable.id,
        standardNumber: standardsTable.number,
        classId: classesTable.id,
        classCode: classesTable.code,
        status: studentEnrollmentsTable.status,
        progression: studentEnrollmentsTable.progression,
        enrolledOn: studentEnrollmentsTable.enrolledOn,
        notes: studentEnrollmentsTable.notes,
      })
      .from(studentEnrollmentsTable)
      .innerJoin(
        academicYearsTable,
        eq(studentEnrollmentsTable.academicYearId, academicYearsTable.id),
      )
      .innerJoin(
        standardsTable,
        eq(studentEnrollmentsTable.standardId, standardsTable.id),
      )
      .innerJoin(
        classesTable,
        eq(studentEnrollmentsTable.classId, classesTable.id),
      )
      .where(
        and(
          eq(studentEnrollmentsTable.schoolId, schoolId),
          eq(studentEnrollmentsTable.studentId, studentId),
        ),
      )
      .orderBy(desc(academicYearsTable.startsOn), desc(studentEnrollmentsTable.enrolledOn)),
    executor
      .select({
        id: studentClassTransfersTable.id,
        academicYearId: studentClassTransfersTable.academicYearId,
        academicYearName: academicYearsTable.name,
        previousStandardId: studentClassTransfersTable.previousStandardId,
        previousClassId: studentClassTransfersTable.previousClassId,
        newStandardId: studentClassTransfersTable.newStandardId,
        newClassId: studentClassTransfersTable.newClassId,
        effectiveOn: studentClassTransfersTable.effectiveOn,
        reason: studentClassTransfersTable.reason,
        changedByUserId: studentClassTransfersTable.changedByUserId,
        changedByName: usersTable.fullName,
        createdAt: studentClassTransfersTable.createdAt,
      })
      .from(studentClassTransfersTable)
      .innerJoin(
        academicYearsTable,
        eq(studentClassTransfersTable.academicYearId, academicYearsTable.id),
      )
      .innerJoin(
        usersTable,
        eq(studentClassTransfersTable.changedByUserId, usersTable.id),
      )
      .where(
        and(
          eq(studentClassTransfersTable.schoolId, schoolId),
          eq(studentClassTransfersTable.studentId, studentId),
        ),
      )
      .orderBy(desc(studentClassTransfersTable.effectiveOn)),
    executor
      .select({
        id: studentExamResultsTable.id,
        enrollmentStandardId: studentEnrollmentsTable.standardId,
        examinationId: examinationsTable.id,
        examinationName: examinationsTable.name,
        academicYearId: academicYearsTable.id,
        academicYearName: academicYearsTable.name,
        subjectId: subjectsTable.id,
        subjectName: subjectsTable.name,
        marksAwarded: studentExamResultsTable.marksAwarded,
        grade: studentExamResultsTable.grade,
        recordedAt: studentExamResultsTable.recordedAt,
        configuration: examinationConfigurationSnapshotsTable.configuration,
      })
      .from(studentExamResultsTable)
      .innerJoin(
        studentEnrollmentsTable,
        eq(studentExamResultsTable.enrollmentId, studentEnrollmentsTable.id),
      )
      .innerJoin(
        examinationsTable,
        eq(studentExamResultsTable.examinationId, examinationsTable.id),
      )
      .innerJoin(
        academicYearsTable,
        eq(studentExamResultsTable.academicYearId, academicYearsTable.id),
      )
      .innerJoin(subjectsTable, eq(studentExamResultsTable.subjectId, subjectsTable.id))
      .leftJoin(
        examinationConfigurationSnapshotsTable,
        eq(
          examinationConfigurationSnapshotsTable.examinationId,
          examinationsTable.id,
        ),
      )
      .where(
        and(
          eq(studentExamResultsTable.schoolId, schoolId),
          eq(studentExamResultsTable.studentId, studentId),
          // A blank (NULL) mark is not a result; zero is.
          isNotNull(studentExamResultsTable.marksAwarded),
          options.includeUnpublishedResults
            ? undefined
            : isNotNull(examinationsTable.resultsPublishedAt),
        ),
      )
      .orderBy(desc(academicYearsTable.startsOn), desc(examinationsTable.createdAt)),
  ]);

  const standardIds = [
    ...new Set(
      transferRows.flatMap((transfer) => [
        transfer.previousStandardId,
        transfer.newStandardId,
      ]),
    ),
  ];
  const classIds = [
    ...new Set(
      transferRows.flatMap((transfer) => [
        transfer.previousClassId,
        transfer.newClassId,
      ]),
    ),
  ];
  const [standardRows, classRows] = await Promise.all([
    standardIds.length
      ? executor
          .select({ id: standardsTable.id, number: standardsTable.number })
          .from(standardsTable)
          .where(
            and(
              eq(standardsTable.schoolId, schoolId),
              inArray(standardsTable.id, standardIds),
            ),
          )
      : [],
    classIds.length
      ? executor
          .select({ id: classesTable.id, code: classesTable.code })
          .from(classesTable)
          .where(inArray(classesTable.id, classIds))
      : [],
  ]);
  const standardNumberById = new Map(
    standardRows.map((standard) => [standard.id, standard.number]),
  );
  const classCodeById = new Map(
    classRows.map((schoolClass) => [schoolClass.id, schoolClass.code]),
  );

  return {
    student: serializeStudent(student),
    enrollments: enrollments.map(serializeEnrollment),
    transfers: transferRows.map((transfer) => ({
      id: transfer.id,
      academicYearId: transfer.academicYearId,
      academicYearName: transfer.academicYearName,
      previousStandardNumber:
        standardNumberById.get(transfer.previousStandardId) ?? 0,
      previousClassCode: classCodeById.get(transfer.previousClassId) ?? "A",
      newStandardNumber: standardNumberById.get(transfer.newStandardId) ?? 0,
      newClassCode: classCodeById.get(transfer.newClassId) ?? "A",
      effectiveOn: transfer.effectiveOn,
      reason: transfer.reason,
      changedByUserId: transfer.changedByUserId,
      changedByName: transfer.changedByName,
      createdAt: transfer.createdAt.toISOString(),
    })),
    examinationResults: resultRows.map((result) => ({
      id: result.id,
      examinationId: result.examinationId,
      examinationName: result.examinationName,
      academicYearId: result.academicYearId,
      academicYearName: result.academicYearName,
      subjectId: result.subjectId,
      subjectName: result.subjectName,
      marksAwarded: Number(result.marksAwarded ?? 0),
      maximumMarks:
        result.configuration?.subjects.find(
          (subject) =>
            subject.subjectId === result.subjectId &&
            subject.standardId === result.enrollmentStandardId,
        )?.maximumMarks ?? null,
      grade: result.grade,
      recordedAt: result.recordedAt.toISOString(),
    })),
  };
}
