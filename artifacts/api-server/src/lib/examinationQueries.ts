import { and, asc, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import {
  academicYearsTable,
  classesTable,
  db,
  examinationClassesTable,
  examinationConfigurationSnapshotsTable,
  examinationDeadlineChangesTable,
  examinationsTable,
  examinationTeacherAllocationsTable,
  schoolsTable,
  standardsTable,
  studentEnrollmentsTable,
  studentExamResultsTable,
  usersTable,
} from "@workspace/db";
import type { ExaminationConfigurationSnapshot } from "@workspace/db";
import { ExaminationError } from "./examinationErrors";
import { processExaminationLifecycle } from "./examinationNotifications";
import {
  getExaminationPhase,
  reminderHoursFrom,
  SCHOOL_TIMEZONE,
  type ExaminationPhase,
} from "./examinationWindow";
import { logger } from "./logger";

/**
 * What the signed-in person may see.
 * - manager: platform administrator or the school's Super Teacher; sees all.
 * - hod: read-only view of every examination in the school.
 * - teacher: only examinations they are allocated to, and only their own classes.
 */
export type ExaminationViewer = {
  userId: string;
  scope: "manager" | "hod" | "teacher";
};

export type Progress = {
  entered: number;
  expected: number;
  percent: number | null;
};

function progressOf(entered: number, expected: number): Progress {
  return {
    entered,
    expected,
    percent: expected > 0 ? Math.min(100, Math.round((entered / expected) * 100)) : null,
  };
}

async function runLifecycleSafely(schoolId: string, now: Date) {
  try {
    await processExaminationLifecycle({ schoolId, now });
  } catch (error) {
    // Notification generation must never make an examination unreadable.
    logger.error({ err: error, schoolId }, "Examination lifecycle processing failed");
  }
}

type ExamRow = {
  exam: typeof examinationsTable.$inferSelect;
  academicYearName: string;
  timezone: string;
};

async function buildViews(
  schoolId: string,
  rows: ExamRow[],
  viewer: ExaminationViewer,
  now: Date,
) {
  if (rows.length === 0) return [];
  const examIds = rows.map((row) => row.exam.id);

  const [classRows, allocationRows, snapshotRows, enrollmentCounts, resultCounts] =
    await Promise.all([
      db
        .select({
          examinationId: examinationClassesTable.examinationId,
          classId: classesTable.id,
          code: classesTable.code,
          standardId: standardsTable.id,
          standardNumber: standardsTable.number,
        })
        .from(examinationClassesTable)
        .innerJoin(classesTable, eq(examinationClassesTable.classId, classesTable.id))
        .innerJoin(standardsTable, eq(classesTable.standardId, standardsTable.id))
        .where(inArray(examinationClassesTable.examinationId, examIds))
        .orderBy(asc(standardsTable.number), asc(classesTable.code)),
      db
        .select({
          id: examinationTeacherAllocationsTable.id,
          examinationId: examinationTeacherAllocationsTable.examinationId,
          classId: examinationTeacherAllocationsTable.classId,
          teacherUserId: examinationTeacherAllocationsTable.teacherUserId,
          teacherName: usersTable.fullName,
          teacherEmail: usersTable.email,
          createdAt: examinationTeacherAllocationsTable.createdAt,
        })
        .from(examinationTeacherAllocationsTable)
        .innerJoin(
          usersTable,
          eq(examinationTeacherAllocationsTable.teacherUserId, usersTable.id),
        )
        .where(inArray(examinationTeacherAllocationsTable.examinationId, examIds)),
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
            eq(studentEnrollmentsTable.schoolId, schoolId),
            eq(studentEnrollmentsTable.status, "active"),
          ),
        )
        .groupBy(studentEnrollmentsTable.academicYearId, studentEnrollmentsTable.classId),
      db
        .select({
          examinationId: studentExamResultsTable.examinationId,
          classId: studentEnrollmentsTable.classId,
          total: sql<number>`count(*)::int`,
        })
        .from(studentExamResultsTable)
        .innerJoin(
          studentEnrollmentsTable,
          eq(studentExamResultsTable.enrollmentId, studentEnrollmentsTable.id),
        )
        .where(
          and(
            inArray(studentExamResultsTable.examinationId, examIds),
            // Only entered marks count towards progress; blank (NULL) does not, zero does.
            isNotNull(studentExamResultsTable.marksAwarded),
          ),
        )
        .groupBy(studentExamResultsTable.examinationId, studentEnrollmentsTable.classId),
    ]);

  const snapshotByExam = new Map<string, ExaminationConfigurationSnapshot>(
    snapshotRows.map((row) => [row.examinationId, row.configuration]),
  );
  const enrolledByYearClass = new Map(
    enrollmentCounts.map((row) => [`${row.academicYearId}:${row.classId}`, row.total]),
  );
  const enteredByExamClass = new Map(
    resultCounts.map((row) => [`${row.examinationId}:${row.classId}`, row.total]),
  );

  return rows.map(({ exam, academicYearName, timezone }) => {
    const phase = getExaminationPhase(exam, now);
    const snapshot = snapshotByExam.get(exam.id);
    const subjectsByStandard = new Map<string, number>();
    for (const subject of snapshot?.subjects ?? []) {
      subjectsByStandard.set(
        subject.standardId,
        (subjectsByStandard.get(subject.standardId) ?? 0) + 1,
      );
    }
    const allocationByClass = new Map(
      allocationRows
        .filter((allocation) => allocation.examinationId === exam.id)
        .map((allocation) => [allocation.classId, allocation]),
    );

    let classes = classRows
      .filter((row) => row.examinationId === exam.id)
      .map((row) => {
        const allocation = allocationByClass.get(row.classId) ?? null;
        const expected =
          (enrolledByYearClass.get(`${exam.academicYearId}:${row.classId}`) ?? 0) *
          (subjectsByStandard.get(row.standardId) ?? 0);
        const entered = enteredByExamClass.get(`${exam.id}:${row.classId}`) ?? 0;
        return {
          classId: row.classId,
          standardId: row.standardId,
          standardNumber: row.standardNumber,
          code: row.code,
          label: `Standard ${row.standardNumber}${row.code}`,
          allocationId: allocation?.id ?? null,
          teacherUserId: allocation?.teacherUserId ?? null,
          teacherName: allocation?.teacherName ?? null,
          progress: progressOf(entered, expected),
        };
      });
    if (viewer.scope === "teacher") {
      classes = classes.filter((item) => item.teacherUserId === viewer.userId);
    }

    const teacherMap = new Map<
      string,
      { userId: string; fullName: string; email: string; classLabels: string[] }
    >();
    for (const item of classes) {
      if (!item.teacherUserId) continue;
      const allocation = allocationByClass.get(item.classId)!;
      const entry = teacherMap.get(item.teacherUserId) ?? {
        userId: item.teacherUserId,
        fullName: allocation.teacherName,
        email: allocation.teacherEmail,
        classLabels: [],
      };
      entry.classLabels.push(item.label);
      teacherMap.set(item.teacherUserId, entry);
    }

    const standards = [
      ...new Map(
        classes.map((item) => [item.standardId, { id: item.standardId, number: item.standardNumber }]),
      ).values(),
    ].sort((a, b) => a.number - b.number);

    const entered = classes.reduce((sum, item) => sum + item.progress.entered, 0);
    const expected = classes.reduce((sum, item) => sum + item.progress.expected, 0);

    return {
      id: exam.id,
      schoolId: exam.schoolId,
      academicYearId: exam.academicYearId,
      academicYearName,
      name: exam.name,
      description: exam.description,
      status: exam.status,
      phase,
      markEntryOpensAt: exam.markEntryOpensAt,
      markEntryClosesAt: exam.markEntryClosesAt,
      timezone,
      settings: { deadlineReminderHours: reminderHoursFrom(exam.settings ?? {}) },
      resultsPublished: exam.resultsPublishedAt !== null,
      resultsPublishedAt: exam.resultsPublishedAt,
      standards,
      classes,
      allocatedTeachers: [...teacherMap.values()],
      subjectCount: new Set((snapshot?.subjects ?? []).map((subject) => subject.subjectId)).size,
      progress: progressOf(entered, expected),
      createdAt: exam.createdAt,
      updatedAt: exam.updatedAt,
    };
  });
}

export type ExaminationView = Awaited<ReturnType<typeof buildViews>>[number];

async function fetchExamRows(
  schoolId: string,
  viewer: ExaminationViewer,
  filters: { academicYearId?: string; examinationId?: string },
): Promise<ExamRow[]> {
  const conditions = [eq(examinationsTable.schoolId, schoolId)];
  if (filters.academicYearId) {
    conditions.push(eq(examinationsTable.academicYearId, filters.academicYearId));
  }
  if (filters.examinationId) {
    conditions.push(eq(examinationsTable.id, filters.examinationId));
  }
  if (viewer.scope === "teacher") {
    conditions.push(
      sql`exists (select 1 from ${examinationTeacherAllocationsTable} a where a.examination_id = ${examinationsTable.id} and a.teacher_user_id = ${viewer.userId})`,
    );
  }
  const rows = await db
    .select({
      exam: examinationsTable,
      academicYearName: academicYearsTable.name,
      timezone: schoolsTable.timezone,
    })
    .from(examinationsTable)
    .innerJoin(academicYearsTable, eq(examinationsTable.academicYearId, academicYearsTable.id))
    .innerJoin(schoolsTable, eq(examinationsTable.schoolId, schoolsTable.id))
    .where(and(...conditions))
    .orderBy(desc(examinationsTable.createdAt));
  return rows.map((row) => ({
    exam: row.exam,
    academicYearName: row.academicYearName,
    timezone: row.timezone || SCHOOL_TIMEZONE,
  }));
}

export async function listExaminations(input: {
  schoolId: string;
  viewer: ExaminationViewer;
  academicYearId?: string;
  phase?: ExaminationPhase;
  now?: Date;
}) {
  const now = input.now ?? new Date();
  await runLifecycleSafely(input.schoolId, now);
  const rows = await fetchExamRows(input.schoolId, input.viewer, {
    academicYearId: input.academicYearId,
  });
  const views = await buildViews(input.schoolId, rows, input.viewer, now);
  return input.phase ? views.filter((view) => view.phase === input.phase) : views;
}

export async function getExaminationDetail(input: {
  schoolId: string;
  examinationId: string;
  viewer: ExaminationViewer;
  now?: Date;
}) {
  const now = input.now ?? new Date();
  await runLifecycleSafely(input.schoolId, now);
  const rows = await fetchExamRows(input.schoolId, input.viewer, {
    examinationId: input.examinationId,
  });
  const [view] = await buildViews(input.schoolId, rows, input.viewer, now);
  // A teacher with no allocation gets the same answer as a missing record.
  if (!view) throw new ExaminationError("not_found", "Examination not found.");

  const [snapshot] = await db
    .select({ configuration: examinationConfigurationSnapshotsTable.configuration })
    .from(examinationConfigurationSnapshotsTable)
    .where(eq(examinationConfigurationSnapshotsTable.examinationId, view.id))
    .limit(1);
  const subjects = new Map<
    string,
    { subjectId: string; subjectName: string; isCapa: boolean; includeInOverall: boolean; standards: Array<{ standardNumber: number; maximumMarks: number }> }
  >();
  const visibleStandards = new Set(view.standards.map((standard) => standard.id));
  for (const subject of snapshot?.configuration.subjects ?? []) {
    if (!visibleStandards.has(subject.standardId)) continue;
    const entry = subjects.get(subject.subjectId) ?? {
      subjectId: subject.subjectId,
      subjectName: subject.subjectName,
      isCapa: subject.isCapa,
      includeInOverall: subject.includeInOverall,
      standards: [],
    };
    entry.standards.push({
      standardNumber: subject.standardNumber,
      maximumMarks: subject.maximumMarks,
    });
    subjects.set(subject.subjectId, entry);
  }

  const changes = await db
    .select({
      id: examinationDeadlineChangesTable.id,
      kind: examinationDeadlineChangesTable.kind,
      previousClosesAt: examinationDeadlineChangesTable.previousClosesAt,
      newClosesAt: examinationDeadlineChangesTable.newClosesAt,
      reason: examinationDeadlineChangesTable.reason,
      changedByUserId: examinationDeadlineChangesTable.changedByUserId,
      changedByName: usersTable.fullName,
      createdAt: examinationDeadlineChangesTable.createdAt,
    })
    .from(examinationDeadlineChangesTable)
    .innerJoin(usersTable, eq(examinationDeadlineChangesTable.changedByUserId, usersTable.id))
    .where(eq(examinationDeadlineChangesTable.examinationId, view.id))
    .orderBy(desc(examinationDeadlineChangesTable.createdAt));

  return {
    examination: view,
    subjects: [...subjects.values()].map((subject) => ({
      ...subject,
      standards: subject.standards.sort((a, b) => a.standardNumber - b.standardNumber),
    })),
    // Teachers see the mark-entry window, but not the managers' internal reasons log.
    deadlineChanges: input.viewer.scope === "teacher" ? [] : changes,
  };
}

/** Super Teacher / HOD monitoring view, grouped by derived phase. */
export async function getExaminationMonitoring(input: {
  schoolId: string;
  viewer: ExaminationViewer;
  academicYearId?: string;
  now?: Date;
}) {
  const now = input.now ?? new Date();
  const all = await listExaminations({
    schoolId: input.schoolId,
    viewer: input.viewer,
    academicYearId: input.academicYearId,
    now,
  });
  const byOpening = (a: ExaminationView, b: ExaminationView) =>
    (a.markEntryOpensAt?.getTime() ?? 0) - (b.markEntryOpensAt?.getTime() ?? 0);
  return {
    generatedAt: now,
    timezone: all[0]?.timezone ?? SCHOOL_TIMEZONE,
    active: all.filter((item) => item.phase === "open").sort(
      (a, b) => (a.markEntryClosesAt?.getTime() ?? 0) - (b.markEntryClosesAt?.getTime() ?? 0),
    ),
    upcoming: all.filter((item) => item.phase === "upcoming").sort(byOpening),
    closed: all
      .filter((item) => item.phase === "closed")
      .sort((a, b) => (b.markEntryClosesAt?.getTime() ?? 0) - (a.markEntryClosesAt?.getTime() ?? 0)),
    drafts: all.filter((item) => item.phase === "draft"),
  };
}
