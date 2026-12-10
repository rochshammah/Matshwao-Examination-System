import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import {
  academicYearsTable,
  auditLogsTable,
  classesTable,
  db,
  departmentsTable,
  examinationsTable,
  membershipsTable,
  schoolsTable,
  standardsTable,
  studentClassTransfersTable,
  studentEnrollmentsTable,
  studentExamResultsTable,
  studentNumberCountersTable,
  studentsTable,
  subjectsTable,
  usersTable,
} from "@workspace/db";
import { initializeSchoolAcademicDefaults } from "./academicDefaults";
import {
  confirmStudentProgression,
  createStudentWithEnrollment,
  getStudentPromotionPreview,
  transferStudentClass,
} from "./studentMutations";
import { findPossibleStudentMatches } from "./studentMatching";
import { getStudentHistory, getStudentPage } from "./studentQueries";
import { purgeAuditRecords } from "./auditTestSupport";

if (process.env.NODE_ENV !== "development") {
  throw new Error("Student lifecycle integration tests require NODE_ENV=development.");
}

const schoolIds: string[] = [];
const userIds: string[] = [];

afterAll(async () => {
  await purgeAuditRecords({ schoolIds, userIds });
  for (const schoolId of schoolIds) {
    await db
      .delete(studentExamResultsTable)
      .where(eq(studentExamResultsTable.schoolId, schoolId));
    await db
      .delete(studentClassTransfersTable)
      .where(eq(studentClassTransfersTable.schoolId, schoolId));
    await db
      .delete(studentEnrollmentsTable)
      .where(eq(studentEnrollmentsTable.schoolId, schoolId));
    await db.delete(studentsTable).where(eq(studentsTable.schoolId, schoolId));
    await db
      .delete(studentNumberCountersTable)
      .where(eq(studentNumberCountersTable.schoolId, schoolId));
    await db.delete(examinationsTable).where(eq(examinationsTable.schoolId, schoolId));
    await db.delete(subjectsTable).where(eq(subjectsTable.schoolId, schoolId));
    await db
      .delete(academicYearsTable)
      .where(eq(academicYearsTable.schoolId, schoolId));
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
    await db.delete(membershipsTable).where(eq(membershipsTable.schoolId, schoolId));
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
      name: `Student lifecycle ${token.slice(0, 8)}`,
      slug: `student-lifecycle-${token}`,
      timezone: "Africa/Gaborone",
    })
    .returning();
  if (!school) throw new Error("Test school was not created.");
  schoolIds.push(school.id);
  await initializeSchoolAcademicDefaults(db, school.id);
  return school;
}

describe("student lifecycle integration", () => {
  it("preserves profiles and academic history across enrolment, transfer, promotion, repetition, and exit", async () => {
    const school = await createTestSchool();
    const [actor] = await db
      .insert(usersTable)
      .values({
        clerkUserId: `integration:${randomUUID()}`,
        email: `${randomUUID()}@student-lifecycle.invalid`,
        fullName: "Student Lifecycle Test Admin",
        status: "active",
        emailVerifiedAt: new Date(),
      })
      .returning();
    if (!actor) throw new Error("Test actor was not created.");
    userIds.push(actor.id);
    await db.insert(membershipsTable).values({
      userId: actor.id,
      schoolId: school.id,
      role: "super_teacher",
      isActive: true,
    });

    const standards = await db
      .select()
      .from(standardsTable)
      .where(eq(standardsTable.schoolId, school.id));
    const standard5 = standards.find((standard) => standard.number === 5)!;
    const standard6 = standards.find((standard) => standard.number === 6)!;
    const standard7 = standards.find((standard) => standard.number === 7)!;
    const classRows = await db
      .select()
      .from(classesTable)
      .where(
        inArray(classesTable.standardId, [
          standard5.id,
          standard6.id,
          standard7.id,
        ]),
      );
    const class5A = classRows.find(
      (schoolClass) =>
        schoolClass.standardId === standard5.id && schoolClass.code === "A",
    )!;
    const class5B = classRows.find(
      (schoolClass) =>
        schoolClass.standardId === standard5.id && schoolClass.code === "B",
    )!;
    const class6A = classRows.find(
      (schoolClass) =>
        schoolClass.standardId === standard6.id && schoolClass.code === "A",
    )!;
    const class7A = classRows.find(
      (schoolClass) =>
        schoolClass.standardId === standard7.id && schoolClass.code === "A",
    )!;
    await db
      .update(classesTable)
      .set({ isActive: true })
      .where(
        inArray(classesTable.id, [
          class5A.id,
          class5B.id,
          class6A.id,
          class7A.id,
        ]),
      );

    const [sourceYear] = await db
      .insert(academicYearsTable)
      .values({
        schoolId: school.id,
        name: "Lifecycle source year",
        startsOn: "2026-01-01",
        endsOn: "2026-12-31",
        status: "active",
      })
      .returning();
    const [targetYear] = await db
      .insert(academicYearsTable)
      .values({
        schoolId: school.id,
        name: "Lifecycle target year",
        startsOn: "2027-01-01",
        endsOn: "2027-12-31",
        status: "closed",
      })
      .returning();
    if (!sourceYear || !targetYear) {
      throw new Error("Test academic years were not created.");
    }

    const createStudent = (name: string, standardId: string, classId: string) =>
      createStudentWithEnrollment({
        schoolId: school.id,
        actorUserId: actor.id,
        fullName: name,
        gender: "not_specified",
        academicYearId: sourceYear.id,
        standardId,
        classId,
        enrolledOn: "2026-02-01",
      });
    const promoted = await createStudent("Kagiso Molefe", standard5.id, class5A.id);
    const repeated = await createStudent("Neo Tlou", standard5.id, class5A.id);
    const withdrawn = await createStudent("Lesego Dube", standard5.id, class5A.id);
    const transferredOut = await createStudent("Tebogo Kgosietsile", standard5.id, class5A.id);
    const completed = await createStudent("Amantle Moagi", standard7.id, class7A.id);

    expect(promoted.student.studentNumber).toBe("STU-000001");
    expect(repeated.student.studentNumber).toBe("STU-000002");

    const possibleMatches = await findPossibleStudentMatches(school.id, {
      fullName: "KAGISO MOLEFE",
      studentNumber: "stu-000001",
      dateOfBirth: null,
    });
    expect(possibleMatches).toHaveLength(1);
    expect(possibleMatches[0]).toMatchObject({
      id: promoted.student.id,
      similarity: 100,
    });
    const otherSchool = await createTestSchool();
    await initializeSchoolAcademicDefaults(db, otherSchool.id);
    expect(
      await findPossibleStudentMatches(otherSchool.id, {
        fullName: "Kagiso Molefe",
      }),
    ).toHaveLength(0);
    await expect(
      createStudentWithEnrollment({
        schoolId: school.id,
        actorUserId: actor.id,
        studentNumber: "stu-000001",
        fullName: "Duplicate Student Number",
        gender: "not_specified",
        academicYearId: sourceYear.id,
        standardId: standard5.id,
        classId: class5A.id,
        enrolledOn: "2026-03-01",
      }),
    ).rejects.toMatchObject({ cause: { code: "23505" } });

    const sourceEnrollmentId = promoted.enrollments[0]!.id;
    const [subject] = await db
      .insert(subjectsTable)
      .values({ schoolId: school.id, name: "Lifecycle test subject" })
      .returning();
    const [examination] = await db
      .insert(examinationsTable)
      .values({
        schoolId: school.id,
        academicYearId: sourceYear.id,
        name: "Lifecycle history check",
      })
      .returning();
    if (!subject || !examination) {
      throw new Error("Test examination and subject were not created.");
    }
    await db.insert(studentExamResultsTable).values({
      schoolId: school.id,
      studentId: promoted.student.id,
      enrollmentId: sourceEnrollmentId,
      academicYearId: sourceYear.id,
      examinationId: examination.id,
      subjectId: subject.id,
      marksAwarded: "78.00",
      grade: "C",
    });

    const searchBeforeProgression = await getStudentPage({
      schoolId: school.id,
      search: "Kagiso",
      academicYearId: sourceYear.id,
      limit: 20,
      offset: 0,
    });
    expect(searchBeforeProgression.items.map((item) => item.student.id)).toContain(
      promoted.student.id,
    );

    await transferStudentClass({
      schoolId: school.id,
      studentId: promoted.student.id,
      actorUserId: actor.id,
      academicYearId: sourceYear.id,
      classId: class5B.id,
      effectiveOn: "2026-06-01",
      reason: "Class size adjustment",
    });

    const preview = await getStudentPromotionPreview({
      schoolId: school.id,
      sourceAcademicYearId: sourceYear.id,
      targetAcademicYearId: targetYear.id,
    });
    expect(preview.students).toHaveLength(5);
    expect(
      preview.students.find((item) => item.student.id === promoted.student.id)
        ?.enrollment.classCode,
    ).toBe("B");

    const result = await confirmStudentProgression({
      schoolId: school.id,
      actorUserId: actor.id,
      sourceAcademicYearId: sourceYear.id,
      targetAcademicYearId: targetYear.id,
      decisions: [
        { studentId: promoted.student.id, action: "promote", targetClassId: class6A.id },
        { studentId: repeated.student.id, action: "repeat", targetClassId: class5B.id },
        { studentId: withdrawn.student.id, action: "withdraw" },
        { studentId: transferredOut.student.id, action: "transfer_out" },
        { studentId: completed.student.id, action: "complete" },
      ],
    });
    expect(result).toMatchObject({
      processedCount: 5,
      enrolledCount: 2,
      completedCount: 1,
      withdrawnCount: 1,
      transferredOutCount: 1,
    });

    const [promotedHistory, repeatHistory, withdrawHistory, transferOutHistory, completedHistory] =
      await Promise.all([
        getStudentHistory(school.id, promoted.student.id, undefined, { includeUnpublishedResults: true }),
        getStudentHistory(school.id, repeated.student.id, undefined, { includeUnpublishedResults: true }),
        getStudentHistory(school.id, withdrawn.student.id, undefined, { includeUnpublishedResults: true }),
        getStudentHistory(school.id, transferredOut.student.id, undefined, { includeUnpublishedResults: true }),
        getStudentHistory(school.id, completed.student.id, undefined, { includeUnpublishedResults: true }),
      ]);
    expect(promotedHistory?.enrollments).toHaveLength(2);
    expect(promotedHistory?.enrollments).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          academicYearId: sourceYear.id,
          standardNumber: 5,
          classCode: "B",
          status: "completed",
        }),
        expect.objectContaining({
          academicYearId: targetYear.id,
          standardNumber: 6,
          progression: "promoted",
          status: "active",
        }),
      ]),
    );
    expect(promotedHistory?.transfers).toEqual([
      expect.objectContaining({
        previousClassCode: "A",
        newClassCode: "B",
        effectiveOn: "2026-06-01",
        reason: "Class size adjustment",
        changedByUserId: actor.id,
      }),
    ]);
    expect(promotedHistory?.examinationResults).toEqual([
      expect.objectContaining({
        examinationId: examination.id,
        marksAwarded: 78,
        grade: "C",
      }),
    ]);
    expect(repeatHistory?.enrollments).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          academicYearId: targetYear.id,
          standardNumber: 5,
          classCode: "B",
          progression: "repeated",
        }),
      ]),
    );
    expect(withdrawHistory?.student.status).toBe("withdrawn");
    expect(withdrawHistory?.enrollments[0]?.status).toBe("withdrawn");
    expect(transferOutHistory?.student.status).toBe("transferred_out");
    expect(transferOutHistory?.enrollments[0]?.status).toBe("transferred_out");
    expect(completedHistory?.student.status).toBe("completed");
    expect(completedHistory?.enrollments[0]?.status).toBe("completed");

    const searchAfterProgression = await getStudentPage({
      schoolId: school.id,
      search: promoted.student.studentNumber,
      academicYearId: targetYear.id,
      limit: 20,
      offset: 0,
    });
    expect(searchAfterProgression.items).toHaveLength(1);
    expect(searchAfterProgression.items[0]?.currentEnrollment).toMatchObject({
      academicYearId: targetYear.id,
      standardNumber: 6,
    });

    const currentDirectoryPage = await getStudentPage({
      schoolId: school.id,
      limit: 20,
      offset: 0,
    });
    expect(
      currentDirectoryPage.items.find(
        (item) => item.student.id === promoted.student.id,
      )?.currentEnrollment,
    ).toBeNull();
    expect(
      currentDirectoryPage.items.find(
        (item) => item.student.id === repeated.student.id,
      )?.currentEnrollment,
    ).toBeNull();
  });
});
