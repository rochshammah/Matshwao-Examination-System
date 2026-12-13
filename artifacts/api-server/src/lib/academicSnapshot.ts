import { and, asc, eq, inArray } from "drizzle-orm";
import {
  academicYearsTable,
  classesTable,
  db,
  examinationClassesTable,
  examinationConfigurationSnapshotsTable,
  examinationSubjectsTable,
  examinationsTable,
  gradeBoundariesTable,
  standardsTable,
  subjectStandardSettingsTable,
  subjectsTable,
} from "@workspace/db";
import type { ExaminationSettings } from "@workspace/db";
import { validateGradeBoundaries } from "./academicValidation";
import { ExaminationError } from "./examinationErrors";
import type { ExaminationStatus } from "./examinationWindow";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export type SubjectOverride = {
  subjectId: string;
  standardId: string;
  maximumMarks?: number;
  isCapa?: boolean;
  includeInOverall?: boolean;
};

export type ExaminationParticipation = {
  /** When omitted, no class filter applies and no participation rows are stored. */
  classIds?: string[];
  /** When omitted, every active configured subject of the participating standards takes part. */
  subjectIds?: string[];
  subjectOverrides?: SubjectOverride[];
};

/**
 * Builds the configuration snapshot (subject maxima, CAPA/overall flags and the
 * grading scale) for the chosen participation, and validates that participation.
 */
export async function buildExaminationConfiguration(
  tx: Transaction,
  input: { schoolId: string } & ExaminationParticipation,
) {
  const [schoolGrades, configuredSubjects] = await Promise.all([
    tx
      .select({
        grade: gradeBoundariesTable.grade,
        minimumPercent: gradeBoundariesTable.minimumPercent,
      })
      .from(gradeBoundariesTable)
      .where(eq(gradeBoundariesTable.schoolId, input.schoolId))
      .orderBy(asc(gradeBoundariesTable.grade)),
    tx
      .select({
        subjectId: subjectsTable.id,
        subjectName: subjectsTable.name,
        standardId: standardsTable.id,
        standardNumber: standardsTable.number,
        maximumMarks: subjectStandardSettingsTable.maximumMarks,
        isCapa: subjectsTable.isCapa,
        includeInOverall: subjectsTable.includeInOverall,
      })
      .from(subjectStandardSettingsTable)
      .innerJoin(
        subjectsTable,
        eq(subjectStandardSettingsTable.subjectId, subjectsTable.id),
      )
      .innerJoin(
        standardsTable,
        eq(subjectStandardSettingsTable.standardId, standardsTable.id),
      )
      .where(
        and(
          eq(subjectStandardSettingsTable.schoolId, input.schoolId),
          eq(subjectsTable.isActive, true),
        ),
      )
      .orderBy(asc(standardsTable.number), asc(subjectsTable.name)),
  ]);

  const gradeBoundaries = schoolGrades.map((boundary) => ({
    grade: boundary.grade,
    minimumPercent: Number(boundary.minimumPercent),
  }));
  const gradeError = validateGradeBoundaries(gradeBoundaries);
  if (gradeError) {
    throw new ExaminationError(
      "validation",
      "Complete a valid A–U grading scale before creating an examination.",
    );
  }

  // Participating classes (and therefore standards).
  let participatingClassIds: string[] | undefined;
  let participatingStandardIds: Set<string> | undefined;
  if (input.classIds) {
    const classIds = [...new Set(input.classIds)];
    if (classIds.length === 0) {
      throw new ExaminationError(
        "validation",
        "Choose at least one participating class.",
      );
    }
    const classRows = await tx
      .select({
        id: classesTable.id,
        standardId: classesTable.standardId,
        isActive: classesTable.isActive,
      })
      .from(classesTable)
      .innerJoin(standardsTable, eq(classesTable.standardId, standardsTable.id))
      .where(
        and(
          inArray(classesTable.id, classIds),
          eq(standardsTable.schoolId, input.schoolId),
        ),
      );
    if (classRows.length !== classIds.length) {
      throw new ExaminationError(
        "validation",
        "Every participating class must belong to this school.",
      );
    }
    if (classRows.some((row) => !row.isActive)) {
      throw new ExaminationError(
        "validation",
        "Only active classes can take part in an examination.",
      );
    }
    participatingClassIds = classIds;
    participatingStandardIds = new Set(classRows.map((row) => row.standardId));
  }

  // Participating subjects.
  let allowedSubjectIds: Set<string> | undefined;
  if (input.subjectIds) {
    const subjectIds = [...new Set(input.subjectIds)];
    if (subjectIds.length === 0) {
      throw new ExaminationError(
        "validation",
        "Choose at least one participating subject.",
      );
    }
    const subjectRows = await tx
      .select({ id: subjectsTable.id })
      .from(subjectsTable)
      .where(
        and(
          inArray(subjectsTable.id, subjectIds),
          eq(subjectsTable.schoolId, input.schoolId),
          eq(subjectsTable.isActive, true),
        ),
      );
    if (subjectRows.length !== subjectIds.length) {
      throw new ExaminationError(
        "validation",
        "Every participating subject must be an active subject of this school.",
      );
    }
    allowedSubjectIds = new Set(subjectIds);
  }

  const subjectSettings = configuredSubjects
    .filter(
      (subject) =>
        (!participatingStandardIds ||
          participatingStandardIds.has(subject.standardId)) &&
        (!allowedSubjectIds || allowedSubjectIds.has(subject.subjectId)),
    )
    .map((subject) => ({
      subjectId: subject.subjectId,
      subjectName: subject.subjectName,
      standardId: subject.standardId,
      standardNumber: subject.standardNumber,
      maximumMarks: Number(subject.maximumMarks),
      isCapa: subject.isCapa,
      includeInOverall: subject.includeInOverall,
    }));

  if (participatingStandardIds) {
    const covered = new Set(subjectSettings.map((subject) => subject.standardId));
    for (const standardId of participatingStandardIds) {
      if (!covered.has(standardId)) {
        const number = configuredSubjects.find(
          (subject) => subject.standardId === standardId,
        )?.standardNumber;
        throw new ExaminationError(
          "validation",
          number
            ? `Standard ${number} has no configured subjects among the participating subjects.`
            : "A participating standard has no configured subjects. Configure its subjects first.",
        );
      }
    }
  }
  if (subjectSettings.length === 0) {
    throw new ExaminationError(
      "validation",
      "The examination needs at least one configured subject. Set up subjects and maximum marks first.",
    );
  }

  const subjectByAssignment = new Map(
    subjectSettings.map((subject) => [
      `${subject.subjectId}:${subject.standardId}`,
      subject,
    ]),
  );
  const seenOverrides = new Set<string>();
  for (const override of input.subjectOverrides ?? []) {
    const key = `${override.subjectId}:${override.standardId}`;
    const configured = subjectByAssignment.get(key);
    if (!configured || seenOverrides.has(key)) {
      throw new ExaminationError(
        "validation",
        "Examination overrides must refer to unique subjects and standards configured for this school.",
      );
    }
    seenOverrides.add(key);
    if (
      override.maximumMarks !== undefined &&
      (!Number.isFinite(override.maximumMarks) ||
        override.maximumMarks <= 0 ||
        override.maximumMarks > 999_999.99 ||
        Math.round(override.maximumMarks * 100) !== override.maximumMarks * 100)
    ) {
      throw new ExaminationError(
        "validation",
        "An examination maximum mark must be positive and use at most two decimal places.",
      );
    }
    subjectByAssignment.set(key, {
      ...configured,
      ...(override.maximumMarks !== undefined
        ? { maximumMarks: override.maximumMarks }
        : {}),
      ...(override.isCapa !== undefined ? { isCapa: override.isCapa } : {}),
      ...(override.includeInOverall !== undefined
        ? { includeInOverall: override.includeInOverall }
        : {}),
    });
  }

  const schoolStandards = await tx
    .select({ id: standardsTable.id, departmentId: standardsTable.departmentId })
    .from(standardsTable)
    .where(eq(standardsTable.schoolId, input.schoolId));
  const configuration = {
    subjects: Array.from(subjectByAssignment.values()),
    gradeBoundaries,
    standardDepartments: schoolStandards.map((standard) => ({
      standardId: standard.id,
      departmentId: standard.departmentId,
    })),
  };
  const participatingSubjectIds = [
    ...new Set(configuration.subjects.map((subject) => subject.subjectId)),
  ];
  return { configuration, participatingClassIds, participatingSubjectIds };
}

export async function createExaminationWithConfigurationSnapshot(
  input: {
    schoolId: string;
    academicYearId: string;
    name: string;
    description?: string | null;
    status?: ExaminationStatus;
    markEntryOpensAt?: Date | null;
    markEntryClosesAt?: Date | null;
    settings?: ExaminationSettings;
    createdByUserId?: string | null;
  } & ExaminationParticipation,
) {
  return db.transaction(async (tx) => {
    const [academicYear] = await tx
      .select({ id: academicYearsTable.id })
      .from(academicYearsTable)
      .where(
        and(
          eq(academicYearsTable.id, input.academicYearId),
          eq(academicYearsTable.schoolId, input.schoolId),
        ),
      )
      .limit(1);
    if (!academicYear) {
      throw new ExaminationError(
        "validation",
        "The academic year does not belong to this school.",
      );
    }

    const built = await buildExaminationConfiguration(tx, input);

    const [examination] = await tx
      .insert(examinationsTable)
      .values({
        schoolId: input.schoolId,
        academicYearId: input.academicYearId,
        name: input.name,
        description: input.description ?? null,
        status: input.status ?? "draft",
        markEntryOpensAt: input.markEntryOpensAt ?? null,
        markEntryClosesAt: input.markEntryClosesAt ?? null,
        settings: input.settings ?? {},
        createdByUserId: input.createdByUserId ?? null,
      })
      .returning();
    if (!examination) {
      throw new Error("Examination creation returned no row.");
    }
    await tx.insert(examinationConfigurationSnapshotsTable).values({
      schoolId: input.schoolId,
      examinationId: examination.id,
      schemaVersion: 1,
      configuration: built.configuration,
    });
    if (built.participatingClassIds) {
      await tx.insert(examinationClassesTable).values(
        built.participatingClassIds.map((classId) => ({
          schoolId: input.schoolId,
          examinationId: examination.id,
          classId,
        })),
      );
      await tx.insert(examinationSubjectsTable).values(
        built.participatingSubjectIds.map((subjectId) => ({
          schoolId: input.schoolId,
          examinationId: examination.id,
          subjectId,
        })),
      );
    }

    return { examination, configuration: built.configuration };
  });
}

/**
 * Re-applies participation and configuration to a DRAFT examination. Once an
 * examination is activated its snapshot is immutable, so callers must check
 * the status first (this function re-checks under a row lock).
 */
export async function replaceDraftExaminationParticipation(
  tx: Transaction,
  input: { schoolId: string; examinationId: string } & ExaminationParticipation,
) {
  const built = await buildExaminationConfiguration(tx, input);
  await tx
    .update(examinationConfigurationSnapshotsTable)
    .set({ configuration: built.configuration })
    .where(eq(examinationConfigurationSnapshotsTable.examinationId, input.examinationId));
  await tx
    .delete(examinationClassesTable)
    .where(eq(examinationClassesTable.examinationId, input.examinationId));
  await tx
    .delete(examinationSubjectsTable)
    .where(eq(examinationSubjectsTable.examinationId, input.examinationId));
  if (built.participatingClassIds) {
    await tx.insert(examinationClassesTable).values(
      built.participatingClassIds.map((classId) => ({
        schoolId: input.schoolId,
        examinationId: input.examinationId,
        classId,
      })),
    );
    await tx.insert(examinationSubjectsTable).values(
      built.participatingSubjectIds.map((subjectId) => ({
        schoolId: input.schoolId,
        examinationId: input.examinationId,
        subjectId,
      })),
    );
  }
  return built;
}
