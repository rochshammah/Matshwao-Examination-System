import { and, asc, eq, inArray, isNotNull } from "drizzle-orm";
import {
  academicYearsTable,
  classesTable,
  db,
  departmentsTable,
  examinationClassesTable,
  examinationConfigurationSnapshotsTable,
  examinationsTable,
  examinationTeacherAllocationsTable,
  schoolAnalysisSettingsTable,
  standardsTable,
  studentEnrollmentsTable,
  studentExamResultsTable,
  studentsTable,
} from "@workspace/db";
import {
  DEFAULT_GRADE_GROUPS,
  marksKey,
  type AnalysisConfig,
  type AnalysisStudent,
  type GradeGroups,
  type MarksLookup,
} from "./analysisEngine";
import { ExaminationError } from "./examinationErrors";

export type AnalysisLevel = "class" | "standard" | "department" | "school";
export type AnalysisScopeInput = { level: AnalysisLevel; id?: string | null };

export type AnalysisViewer = {
  userId: string;
  /** manager: platform administrator or the school's Super Teacher. */
  scope: "manager" | "hod" | "teacher";
};

export type ClassInfo = {
  classId: string;
  label: string;
  code: string;
  standardId: string;
  standardNumber: number;
  departmentId: string | null;
};

export type ExaminationDataset = {
  examination: {
    id: string;
    schoolId: string;
    name: string;
    status: "draft" | "active" | "archived";
    academicYearId: string;
    academicYearName: string;
    resultsPublished: boolean;
  };
  config: AnalysisConfig;
  classes: ClassInfo[];
  standards: Array<{ id: string; number: number; departmentId: string | null }>;
  departments: Array<{ id: string; name: string; headUserId: string | null }>;
  /** Where each standard's department came from: the examination's own snapshot, or (older examinations) the current setup. */
  departmentMapping: "snapshot" | "current";
  students: AnalysisStudent[];
  marks: MarksLookup;
};

export const LEVEL_LABEL: Record<AnalysisLevel, string> = {
  class: "Class", standard: "Standard", department: "Department", school: "School",
};

/** The school's AB/ABC/DEU definitions: its own settings, or the initial defaults. */
export async function loadGradeGroups(schoolId: string): Promise<{ groups: GradeGroups; isDefault: boolean }> {
  const [row] = await db
    .select({ gradeGroups: schoolAnalysisSettingsTable.gradeGroups })
    .from(schoolAnalysisSettingsTable)
    .where(eq(schoolAnalysisSettingsTable.schoolId, schoolId))
    .limit(1);
  return row ? { groups: row.gradeGroups, isDefault: false } : { groups: DEFAULT_GRADE_GROUPS, isDefault: true };
}

/**
 * Loads everything needed to analyse one examination. Subjects, maximum marks,
 * CAPA flags, grade boundaries and (for new examinations) the department of
 * each standard all come from the examination's configuration SNAPSHOT, so
 * later changes to the school's setup cannot change a historical result.
 *
 * Students are those enrolled, in the examination's academic year, in a class
 * that took part, who are still active or completed the year, plus anyone who
 * has an entered mark (for example a learner who withdrew after being
 * assessed). A withdrawn learner with no marks is not counted as pending.
 */
export async function loadExaminationDataset(schoolId: string, examinationId: string): Promise<ExaminationDataset> {
  const [exam] = await db
    .select({ exam: examinationsTable, yearName: academicYearsTable.name })
    .from(examinationsTable)
    .innerJoin(academicYearsTable, eq(examinationsTable.academicYearId, academicYearsTable.id))
    .where(and(eq(examinationsTable.id, examinationId), eq(examinationsTable.schoolId, schoolId)))
    .limit(1);
  if (!exam) throw new ExaminationError("not_found", "Examination not found.");

  const [snapshotRow] = await db
    .select({ configuration: examinationConfigurationSnapshotsTable.configuration })
    .from(examinationConfigurationSnapshotsTable)
    .where(eq(examinationConfigurationSnapshotsTable.examinationId, examinationId))
    .limit(1);
  if (!snapshotRow) throw new ExaminationError("not_found", "The examination has no configuration snapshot.");
  const snapshot = snapshotRow.configuration;

  const [classRows, standardRows, departmentRows] = await Promise.all([
    db
      .select({
        classId: classesTable.id, code: classesTable.code, standardId: standardsTable.id,
        standardNumber: standardsTable.number, currentDepartmentId: standardsTable.departmentId,
      })
      .from(examinationClassesTable)
      .innerJoin(classesTable, eq(examinationClassesTable.classId, classesTable.id))
      .innerJoin(standardsTable, eq(classesTable.standardId, standardsTable.id))
      .where(eq(examinationClassesTable.examinationId, examinationId))
      .orderBy(asc(standardsTable.number), asc(classesTable.code)),
    db
      .select({ id: standardsTable.id, number: standardsTable.number, departmentId: standardsTable.departmentId })
      .from(standardsTable)
      .where(eq(standardsTable.schoolId, schoolId)),
    db
      .select({ id: departmentsTable.id, name: departmentsTable.name, headUserId: departmentsTable.headOfDepartmentUserId })
      .from(departmentsTable)
      .where(eq(departmentsTable.schoolId, schoolId))
      .orderBy(asc(departmentsTable.minimumStandard)),
  ]);

  const snapshotMapping = snapshot.standardDepartments
    ? new Map(snapshot.standardDepartments.map((item) => [item.standardId, item.departmentId]))
    : null;
  const departmentOf = (standardId: string, current: string | null) =>
    snapshotMapping ? (snapshotMapping.get(standardId) ?? null) : current;
  const standards = standardRows.map((row) => ({ ...row, departmentId: departmentOf(row.id, row.departmentId) }));

  const classes: ClassInfo[] = classRows.map((row) => ({
    classId: row.classId,
    code: row.code,
    label: `Standard ${row.standardNumber}${row.code}`,
    standardId: row.standardId,
    standardNumber: row.standardNumber,
    departmentId: departmentOf(row.standardId, row.currentDepartmentId),
  }));
  const classIds = classes.map((item) => item.classId);

  const enrollments = classIds.length
    ? await db
        .select({
          enrollmentId: studentEnrollmentsTable.id,
          studentId: studentsTable.id,
          studentNumber: studentsTable.studentNumber,
          fullName: studentsTable.fullName,
          gender: studentsTable.gender,
          classId: studentEnrollmentsTable.classId,
          status: studentEnrollmentsTable.status,
        })
        .from(studentEnrollmentsTable)
        .innerJoin(studentsTable, eq(studentEnrollmentsTable.studentId, studentsTable.id))
        .where(
          and(
            eq(studentEnrollmentsTable.schoolId, schoolId),
            eq(studentEnrollmentsTable.academicYearId, exam.exam.academicYearId),
            inArray(studentEnrollmentsTable.classId, classIds),
          ),
        )
    : [];

  const resultRows = await db
    .select({
      enrollmentId: studentExamResultsTable.enrollmentId,
      subjectId: studentExamResultsTable.subjectId,
      marks: studentExamResultsTable.marksAwarded,
    })
    .from(studentExamResultsTable)
    .where(
      and(
        eq(studentExamResultsTable.examinationId, examinationId),
        // Blank (NULL) marks are pending and are simply absent from the lookup.
        isNotNull(studentExamResultsTable.marksAwarded),
      ),
    );
  const marks = new Map<string, number | null>();
  const withMarks = new Set<string>();
  for (const row of resultRows) {
    marks.set(marksKey(row.enrollmentId, row.subjectId), Number(row.marks));
    withMarks.add(row.enrollmentId);
  }

  const classById = new Map(classes.map((item) => [item.classId, item]));
  const students: AnalysisStudent[] = enrollments
    .filter((row) => row.status === "active" || row.status === "completed" || withMarks.has(row.enrollmentId))
    .map((row) => {
      const cls = classById.get(row.classId)!;
      return {
        studentId: row.studentId,
        enrollmentId: row.enrollmentId,
        studentNumber: row.studentNumber,
        fullName: row.fullName,
        gender: row.gender,
        classId: row.classId,
        standardId: cls.standardId,
        departmentId: cls.departmentId,
      };
    })
    .sort((a, b) => a.fullName.localeCompare(b.fullName) || a.studentNumber.localeCompare(b.studentNumber));

  return {
    examination: {
      id: exam.exam.id,
      schoolId: exam.exam.schoolId,
      name: exam.exam.name,
      status: exam.exam.status,
      academicYearId: exam.exam.academicYearId,
      academicYearName: exam.yearName,
      resultsPublished: exam.exam.resultsPublishedAt !== null,
    },
    config: { subjects: snapshot.subjects, gradeBoundaries: snapshot.gradeBoundaries },
    classes,
    standards,
    departments: departmentRows,
    departmentMapping: snapshotMapping ? "snapshot" : "current",
    students,
    marks,
  };
}

// ───────────────────────── Scopes ─────────────────────────

export type ResolvedScope = {
  level: AnalysisLevel;
  id: string | null;
  label: string;
  students: AnalysisStudent[];
  classes: ClassInfo[];
};

/** Turns {level, id} into the set of students and classes it covers. A scope is just a filter. */
export function resolveScope(dataset: ExaminationDataset, scope: AnalysisScopeInput): ResolvedScope {
  const missing = (what: string) => new ExaminationError("validation", `${what} did not take part in this examination.`);
  const needId = () => {
    if (!scope.id) throw new ExaminationError("validation", `Choose a ${scope.level}.`);
    return scope.id;
  };
  switch (scope.level) {
    case "class": {
      const id = needId();
      const cls = dataset.classes.find((item) => item.classId === id);
      if (!cls) throw missing("That class");
      return { level: "class", id, label: cls.label, classes: [cls], students: dataset.students.filter((s) => s.classId === id) };
    }
    case "standard": {
      const id = needId();
      const classes = dataset.classes.filter((item) => item.standardId === id);
      if (classes.length === 0) throw missing("That standard");
      return {
        level: "standard", id, label: `Standard ${classes[0]!.standardNumber}`, classes,
        students: dataset.students.filter((s) => s.standardId === id),
      };
    }
    case "department": {
      const id = needId();
      const department = dataset.departments.find((item) => item.id === id);
      const classes = dataset.classes.filter((item) => item.departmentId === id);
      if (!department || classes.length === 0) throw missing("That department");
      return {
        level: "department", id, label: department.name, classes,
        students: dataset.students.filter((s) => s.departmentId === id),
      };
    }
    default:
      return { level: "school", id: null, label: "Whole school", classes: dataset.classes, students: dataset.students };
  }
}

export type ScopeOption = { level: AnalysisLevel; id: string | null; label: string };

/** Every scope that exists for this examination (unfiltered by permission). */
export function allScopes(dataset: ExaminationDataset): ScopeOption[] {
  const standards = [...new Map(dataset.classes.map((c) => [c.standardId, c.standardNumber])).entries()].sort((a, b) => a[1] - b[1]);
  const departmentIds = new Set(dataset.classes.map((c) => c.departmentId).filter((id): id is string => id !== null));
  return [
    { level: "school", id: null, label: "Whole school" },
    ...dataset.departments.filter((d) => departmentIds.has(d.id)).map((d) => ({ level: "department" as const, id: d.id, label: d.name })),
    ...standards.map(([id, number]) => ({ level: "standard" as const, id, label: `Standard ${number}` })),
    ...dataset.classes.map((c) => ({ level: "class" as const, id: c.classId, label: c.label })),
  ];
}

// ───────────────────────── Permissions ─────────────────────────

export type AnalysisAccess = {
  /** Why nothing at all is allowed (e.g. unpublished results for a non-manager). */
  denied: string | null;
  allows: (scope: { level: AnalysisLevel; id: string | null }) => boolean;
  isManager: boolean;
};

/**
 * Who may analyse what.
 *  - Super Teachers and platform administrators: every scope, any time.
 *  - HODs: the departments they head (and the standards and classes within),
 *    only once the Super Teacher has published the examination's results.
 *  - Teachers: classes they are allocated to for this examination, only once published.
 * Nobody else.
 */
export async function analysisAccess(viewer: AnalysisViewer, dataset: ExaminationDataset): Promise<AnalysisAccess> {
  if (viewer.scope === "manager") return { denied: null, allows: () => true, isManager: true };
  if (!dataset.examination.resultsPublished) {
    return {
      denied: "Results for this examination have not been published yet.",
      allows: () => false,
      isManager: false,
    };
  }
  if (viewer.scope === "hod") {
    const headed = new Set(dataset.departments.filter((d) => d.headUserId === viewer.userId).map((d) => d.id));
    const classOk = (classId: string) => {
      const cls = dataset.classes.find((c) => c.classId === classId);
      return Boolean(cls?.departmentId && headed.has(cls.departmentId));
    };
    return {
      denied: headed.size === 0 ? "You are not the head of a department." : null,
      isManager: false,
      allows: (scope) => {
        if (scope.level === "department") return Boolean(scope.id && headed.has(scope.id));
        if (scope.level === "standard") return dataset.classes.some((c) => c.standardId === scope.id && classOk(c.classId));
        if (scope.level === "class") return Boolean(scope.id && classOk(scope.id));
        return false;
      },
    };
  }
  const allocations = await db
    .select({ classId: examinationTeacherAllocationsTable.classId })
    .from(examinationTeacherAllocationsTable)
    .where(
      and(
        eq(examinationTeacherAllocationsTable.examinationId, dataset.examination.id),
        eq(examinationTeacherAllocationsTable.teacherUserId, viewer.userId),
      ),
    );
  const mine = new Set(allocations.map((a) => a.classId));
  return {
    denied: mine.size === 0 ? "You are not allocated to any class for this examination." : null,
    isManager: false,
    allows: (scope) => scope.level === "class" && Boolean(scope.id && mine.has(scope.id)),
  };
}

export function assertScopeAllowed(access: AnalysisAccess, scope: { level: AnalysisLevel; id: string | null }) {
  if (access.denied) throw new ExaminationError("forbidden", access.denied);
  if (!access.allows(scope)) {
    throw new ExaminationError("forbidden", "You do not have access to analysis for that part of the school.");
  }
}
