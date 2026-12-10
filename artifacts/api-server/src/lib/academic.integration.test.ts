import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { purgeAuditRecords } from "./auditTestSupport";
import {
  academicYearsTable,
  classesTable,
  db,
  departmentsTable,
  examinationConfigurationSnapshotsTable,
  examinationsTable,
  gradeBoundariesTable,
  membershipsTable,
  schoolsTable,
  standardsTable,
  subjectStandardSettingsTable,
  subjectsTable,
  usersTable,
} from "@workspace/db";
import { initializeSchoolAcademicDefaults } from "./academicDefaults";
import { createExaminationWithConfigurationSnapshot } from "./academicSnapshot";
import { GRADE_CODES } from "./academicValidation";

if (process.env.NODE_ENV !== "development") {
  throw new Error("Academic integration tests require NODE_ENV=development.");
}

const schoolIds: string[] = [];
const userIds: string[] = [];

afterAll(async () => {
  await purgeAuditRecords({ schoolIds, userIds });
  for (const schoolId of schoolIds) {
    await db
      .delete(examinationConfigurationSnapshotsTable)
      .where(eq(examinationConfigurationSnapshotsTable.schoolId, schoolId));
    await db
      .delete(examinationsTable)
      .where(eq(examinationsTable.schoolId, schoolId));
    await db
      .delete(membershipsTable)
      .where(eq(membershipsTable.schoolId, schoolId));
    const schoolStandards = await db
      .select({ id: standardsTable.id })
      .from(standardsTable)
      .where(eq(standardsTable.schoolId, schoolId));
    if (schoolStandards.length) {
      await db
        .delete(classesTable)
        .where(
          inArray(
            classesTable.standardId,
            schoolStandards.map((standard) => standard.id),
          ),
        );
    }
    await db
      .delete(standardsTable)
      .where(eq(standardsTable.schoolId, schoolId));
    await db
      .delete(departmentsTable)
      .where(eq(departmentsTable.schoolId, schoolId));
    await db.delete(schoolsTable).where(eq(schoolsTable.id, schoolId));
  }
  for (const userId of userIds) {
    await db.delete(usersTable).where(eq(usersTable.id, userId));
  }
});

async function createTestSchool() {
  const token = randomUUID();
  const [school] = await db
    .insert(schoolsTable)
    .values({
      name: `Academic integration ${token.slice(0, 8)}`,
      slug: `academic-test-${token}`,
      timezone: "Africa/Gaborone",
    })
    .returning();
  if (!school) throw new Error("Test school was not created.");
  schoolIds.push(school.id);
  await initializeSchoolAcademicDefaults(db, school.id);
  return school;
}

describe("school academic configuration integration", () => {
  it("creates, edits, scopes, and snapshots academic records", async () => {
    const school = await createTestSchool();
    const otherSchool = await createTestSchool();

    const departments = await db
      .select()
      .from(departmentsTable)
      .where(eq(departmentsTable.schoolId, school.id));
    const otherDepartments = await db
      .select()
      .from(departmentsTable)
      .where(eq(departmentsTable.schoolId, otherSchool.id));
    expect(departments.map((department) => department.name).sort()).toEqual([
      "Infant Department",
      "Middle Department",
      "Upper Department",
    ]);
    expect(otherDepartments).toHaveLength(3);

    const standards = await db
      .select()
      .from(standardsTable)
      .where(eq(standardsTable.schoolId, school.id));
    const otherClasses = await db
      .select({ isActive: classesTable.isActive })
      .from(classesTable)
      .innerJoin(
        standardsTable,
        eq(classesTable.standardId, standardsTable.id),
      )
      .where(eq(standardsTable.schoolId, otherSchool.id));
    expect(standards.map((standard) => standard.number).sort()).toEqual([
      1, 2, 3, 4, 5, 6, 7,
    ]);
    expect(otherClasses).toHaveLength(21);
    expect(otherClasses.every((row) => row.isActive === false)).toBe(true);

    const hodEmail = `${randomUUID()}@academic-test.invalid`;
    const [hod] = await db
      .insert(usersTable)
      .values({
        clerkUserId: `integration:${randomUUID()}`,
        email: hodEmail,
        fullName: "Academic Test HOD",
        status: "active",
        emailVerifiedAt: new Date(),
      })
      .returning();
    if (!hod) throw new Error("Test HOD was not created.");
    userIds.push(hod.id);
    await db.insert(membershipsTable).values({
      userId: hod.id,
      schoolId: school.id,
      role: "hod",
      isActive: true,
    });

    const infantDepartment = departments.find(
      (department) => department.name === "Infant Department",
    )!;
    await db
      .update(departmentsTable)
      .set({ headOfDepartmentUserId: hod.id })
      .where(eq(departmentsTable.id, infantDepartment.id));
    const [assignedDepartment] = await db
      .select()
      .from(departmentsTable)
      .where(eq(departmentsTable.id, infantDepartment.id));
    expect(assignedDepartment?.headOfDepartmentUserId).toBe(hod.id);

    const standard1 = standards.find((standard) => standard.number === 1)!;
    const standard7 = standards.find((standard) => standard.number === 7)!;
    const [classA] = await db
      .select()
      .from(classesTable)
      .where(
        and(
          eq(classesTable.standardId, standard1.id),
          eq(classesTable.code, "A"),
        ),
      );
    const [otherStandard1] = await db
      .select()
      .from(standardsTable)
      .where(
        and(
          eq(standardsTable.schoolId, otherSchool.id),
          eq(standardsTable.number, 1),
        ),
      );
    const [otherClassA] = await db
      .select()
      .from(classesTable)
      .where(
        and(
          eq(classesTable.standardId, otherStandard1.id),
          eq(classesTable.code, "A"),
        ),
      );
    await db
      .update(classesTable)
      .set({ isActive: true })
      .where(eq(classesTable.id, classA.id));
    const [editedClassA] = await db
      .select()
      .from(classesTable)
      .where(eq(classesTable.id, classA.id));
    expect(editedClassA?.isActive).toBe(true);
    expect(otherClassA?.isActive).toBe(false);

    const [year] = await db
      .insert(academicYearsTable)
      .values({
        schoolId: school.id,
        name: "Integration year",
        startsOn: "2027-01-01",
        endsOn: "2027-12-31",
        status: "closed",
      })
      .returning();
    if (!year) throw new Error("Test academic year was not created.");
    await db
      .update(academicYearsTable)
      .set({ name: "Updated integration year", startsOn: "2027-02-01", status: "active" })
      .where(eq(academicYearsTable.id, year.id));
    const [editedYear] = await db
      .select()
      .from(academicYearsTable)
      .where(eq(academicYearsTable.id, year.id));
    expect(editedYear?.name).toBe("Updated integration year");
    expect(editedYear?.startsOn).toBe("2027-02-01");
    expect(editedYear?.status).toBe("active");
    await expect(
      db
        .insert(academicYearsTable)
        .values({
          schoolId: school.id,
          name: "Second active year",
          startsOn: "2028-01-01",
          endsOn: "2028-12-31",
          status: "active",
        })
        .returning(),
    ).rejects.toThrow();

    const [subject] = await db
      .insert(subjectsTable)
      .values({
        schoolId: school.id,
        name: "English",
        isCapa: false,
        includeInOverall: true,
      })
      .returning();
    if (!subject) throw new Error("Test subject was not created.");
    await db.insert(subjectStandardSettingsTable).values([
      {
        schoolId: school.id,
        subjectId: subject.id,
        standardId: standard1.id,
        maximumMarks: "20.00",
      },
      {
        schoolId: school.id,
        subjectId: subject.id,
        standardId: standard7.id,
        maximumMarks: "80.00",
      },
    ]);
    await db
      .update(subjectsTable)
      .set({ name: "English Language", isCapa: true })
      .where(eq(subjectsTable.id, subject.id));
    const subjectSettings = await db
      .select({
        standardId: subjectStandardSettingsTable.standardId,
        maximumMarks: subjectStandardSettingsTable.maximumMarks,
      })
      .from(subjectStandardSettingsTable)
      .where(eq(subjectStandardSettingsTable.subjectId, subject.id));
    expect(subjectSettings.map((setting) => Number(setting.maximumMarks)).sort()).toEqual([
      20, 80,
    ]);

    const boundaries = GRADE_CODES.map((grade, index) => ({
      schoolId: school.id,
      grade,
      minimumPercent: (100 - index * 5).toFixed(2),
    }));
    await db.insert(gradeBoundariesTable).values(boundaries);
    await db
      .update(gradeBoundariesTable)
      .set({ minimumPercent: "99.00" })
      .where(
        and(
          eq(gradeBoundariesTable.schoolId, school.id),
          eq(gradeBoundariesTable.grade, "A"),
        ),
      );
    const configuredGrades = await db
      .select()
      .from(gradeBoundariesTable)
      .where(eq(gradeBoundariesTable.schoolId, school.id));
    expect(configuredGrades).toHaveLength(21);
    expect(
      Number(
        configuredGrades.find((boundary) => boundary.grade === "A")?.minimumPercent,
      ),
    ).toBe(99);

    const createdExam = await createExaminationWithConfigurationSnapshot({
      schoolId: school.id,
      academicYearId: year.id,
      name: "Integration snapshot exam",
      subjectOverrides: [
        {
          subjectId: subject.id,
          standardId: standard1.id,
          maximumMarks: 25,
          isCapa: true,
          includeInOverall: false,
        },
      ],
    });
    const [savedSnapshot] = await db
      .select()
      .from(examinationConfigurationSnapshotsTable)
      .where(
        eq(
          examinationConfigurationSnapshotsTable.examinationId,
          createdExam.examination.id,
        ),
      );
    expect(
      savedSnapshot?.configuration.subjects.find(
        (item) => item.standardId === standard1.id,
      ),
    ).toMatchObject({
      maximumMarks: 25,
      isCapa: true,
      includeInOverall: false,
    });
    expect(
      savedSnapshot?.configuration.gradeBoundaries.find(
        (boundary) => boundary.grade === "A",
      )?.minimumPercent,
    ).toBe(99);

    await db
      .update(subjectStandardSettingsTable)
      .set({ maximumMarks: "30.00" })
      .where(
        and(
          eq(subjectStandardSettingsTable.subjectId, subject.id),
          eq(subjectStandardSettingsTable.standardId, standard1.id),
        ),
      );
    await db
      .update(gradeBoundariesTable)
      .set({ minimumPercent: "98.00" })
      .where(
        and(
          eq(gradeBoundariesTable.schoolId, school.id),
          eq(gradeBoundariesTable.grade, "A"),
        ),
      );
    const [unchangedSnapshot] = await db
      .select()
      .from(examinationConfigurationSnapshotsTable)
      .where(
        eq(
          examinationConfigurationSnapshotsTable.examinationId,
          createdExam.examination.id,
        ),
      );
    expect(
      unchangedSnapshot?.configuration.subjects.find(
        (item) => item.standardId === standard1.id,
      )?.maximumMarks,
    ).toBe(25);
    expect(
      unchangedSnapshot?.configuration.gradeBoundaries.find(
        (boundary) => boundary.grade === "A",
      )?.minimumPercent,
    ).toBe(99);

    const otherSubjects = await db
      .select()
      .from(subjectsTable)
      .where(eq(subjectsTable.schoolId, otherSchool.id));
    const otherGrades = await db
      .select()
      .from(gradeBoundariesTable)
      .where(eq(gradeBoundariesTable.schoolId, otherSchool.id));
    expect(otherSubjects).toHaveLength(0);
    expect(otherGrades).toHaveLength(0);
  });
});
