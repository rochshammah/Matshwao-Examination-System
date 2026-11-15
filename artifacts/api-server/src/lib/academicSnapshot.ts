import { and, asc, eq } from "drizzle-orm";
import {
  academicYearsTable,
  db,
  examinationConfigurationSnapshotsTable,
  examinationsTable,
  gradeBoundariesTable,
  standardsTable,
  subjectStandardSettingsTable,
  subjectsTable,
} from "@workspace/db";
import { validateGradeBoundaries } from "./academicValidation";

export async function createExaminationWithConfigurationSnapshot(input: {
  schoolId: string;
  academicYearId: string;
  name: string;
  subjectOverrides?: Array<{
    subjectId: string;
    standardId: string;
    maximumMarks?: number;
    isCapa?: boolean;
    includeInOverall?: boolean;
  }>;
}) {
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
      throw new Error("The academic year does not belong to this school.");
    }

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
      throw new Error(
        "Complete a valid A–U grading scale before creating an examination.",
      );
    }

    const subjectSettings = configuredSubjects.map((subject) => ({
      subjectId: subject.subjectId,
      subjectName: subject.subjectName,
      standardId: subject.standardId,
      standardNumber: subject.standardNumber,
      maximumMarks: Number(subject.maximumMarks),
      isCapa: subject.isCapa,
      includeInOverall: subject.includeInOverall,
    }));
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
        throw new Error(
          "Examination overrides must refer to unique subjects and standards configured for this school.",
        );
      }
      seenOverrides.add(key);
      if (
        override.maximumMarks !== undefined &&
        (!Number.isFinite(override.maximumMarks) ||
          override.maximumMarks <= 0 ||
          override.maximumMarks > 999_999.99 ||
          Math.round(override.maximumMarks * 100) !==
            override.maximumMarks * 100)
      ) {
        throw new Error(
          "An examination maximum mark must be positive and use at most two decimal places.",
        );
      }
      subjectByAssignment.set(key, {
        ...configured,
        ...(override.maximumMarks !== undefined
          ? { maximumMarks: override.maximumMarks }
          : {}),
        ...(override.isCapa !== undefined
          ? { isCapa: override.isCapa }
          : {}),
        ...(override.includeInOverall !== undefined
          ? { includeInOverall: override.includeInOverall }
          : {}),
      });
    }

    const configuration = {
      subjects: Array.from(subjectByAssignment.values()),
      gradeBoundaries,
    };

    const [examination] = await tx
      .insert(examinationsTable)
      .values({
        schoolId: input.schoolId,
        academicYearId: input.academicYearId,
        name: input.name,
      })
      .returning();
    if (!examination) {
      throw new Error("Examination creation returned no row.");
    }
    await tx.insert(examinationConfigurationSnapshotsTable).values({
      schoolId: input.schoolId,
      examinationId: examination.id,
      schemaVersion: 1,
      configuration,
    });

    return { examination, configuration };
  });
}
