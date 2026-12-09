import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import {
  academicYearsTable,
  classesTable,
  db,
  gradeBoundariesTable,
  membershipsTable,
  pool,
  schoolsTable,
  standardsTable,
  studentEnrollmentsTable,
  studentsTable,
  subjectStandardSettingsTable,
  subjectsTable,
  usersTable,
} from "@workspace/db";
import { initializeSchoolAcademicDefaults } from "./academicDefaults";
import { GRADE_CODES } from "./academicValidation";

if (process.env.NODE_ENV !== "development") {
  throw new Error("Examination integration tests require NODE_ENV=development.");
}

const schoolIds: string[] = [];
const userIds: string[] = [];

export async function createUser(
  label: string,
  options: { status?: "active" | "pending" } = {},
) {
  const token = randomUUID();
  const [user] = await db
    .insert(usersTable)
    .values({
      clerkUserId: `kit:${token}`,
      email: `${label}-${token.slice(0, 8)}@exam-test.invalid`,
      fullName: `Test ${label}`,
      status: options.status ?? "active",
      emailVerifiedAt: new Date(),
    })
    .returning();
  userIds.push(user!.id);
  return user!;
}

export async function addMembership(
  userId: string,
  schoolId: string,
  role: "super_teacher" | "teacher" | "hod",
  isActive = true,
) {
  await db.insert(membershipsTable).values({ userId, schoolId, role, isActive });
}

export type Fixture = Awaited<ReturnType<typeof createFixture>>;

/** One school with Standards 5–6 classes, subjects, grading, a year and users. */
export async function createFixture() {
  const token = randomUUID();
  const [school] = await db
    .insert(schoolsTable)
    .values({
      name: `Exam kit ${token.slice(0, 8)}`,
      slug: `exam-kit-${token}`,
      timezone: "Africa/Gaborone",
    })
    .returning();
  schoolIds.push(school!.id);
  await initializeSchoolAcademicDefaults(db, school!.id);

  const standards = await db
    .select()
    .from(standardsTable)
    .where(eq(standardsTable.schoolId, school!.id));
  const standardId = (n: number) => standards.find((s) => s.number === n)!.id;
  const allClasses = await db
    .select({ id: classesTable.id, code: classesTable.code, standardId: classesTable.standardId })
    .from(classesTable)
    .innerJoin(standardsTable, eq(classesTable.standardId, standardsTable.id))
    .where(eq(standardsTable.schoolId, school!.id));
  const classOf = (n: number, code: string) =>
    allClasses.find((c) => c.standardId === standardId(n) && c.code === code)!;
  const class5A = classOf(5, "A");
  const class6A = classOf(6, "A");
  const class6B = classOf(6, "B");
  const inactive6C = classOf(6, "C");
  for (const c of [class5A, class6A, class6B]) {
    await db.update(classesTable).set({ isActive: true }).where(eq(classesTable.id, c.id));
  }

  await db.insert(gradeBoundariesTable).values(
    GRADE_CODES.map((grade, index) => ({
      schoolId: school!.id,
      grade,
      minimumPercent: String(100 - index * 5),
    })),
  );

  const [english, maths, art] = await db
    .insert(subjectsTable)
    .values([
      { schoolId: school!.id, name: "English" },
      { schoolId: school!.id, name: "Mathematics" },
      { schoolId: school!.id, name: "Art" },
    ])
    .returning();
  await db.insert(subjectStandardSettingsTable).values(
    [5, 6].flatMap((n) =>
      [english!, maths!].map((subject) => ({
        schoolId: school!.id,
        subjectId: subject.id,
        standardId: standardId(n),
        maximumMarks: "100",
      })),
    ),
  );

  const [year] = await db
    .insert(academicYearsTable)
    .values({
      schoolId: school!.id,
      name: "2026",
      startsOn: "2026-01-12",
      endsOn: "2026-12-04",
      status: "active",
    })
    .returning();

  const superTeacher = await createUser("super");
  const teacher1 = await createUser("teacher1");
  const teacher2 = await createUser("teacher2");
  const hod = await createUser("hod");
  const lapsedTeacher = await createUser("lapsed");
  await addMembership(superTeacher.id, school!.id, "super_teacher");
  await addMembership(teacher1.id, school!.id, "teacher");
  await addMembership(teacher2.id, school!.id, "teacher");
  await addMembership(hod.id, school!.id, "hod");
  await addMembership(lapsedTeacher.id, school!.id, "teacher", false);

  // Two active students in 6A so mark-entry progress has a denominator.
  const students = [];
  for (const name of ["Student One", "Student Two"]) {
    const [student] = await db
      .insert(studentsTable)
      .values({
        schoolId: school!.id,
        studentNumber: `K-${randomUUID().slice(0, 8)}`,
        fullName: name,
        gender: "not_specified",
        createdByUserId: superTeacher.id,
      })
      .returning();
    const [enrollment] = await db
      .insert(studentEnrollmentsTable)
      .values({
        schoolId: school!.id,
        studentId: student!.id,
        academicYearId: year!.id,
        standardId: standardId(6),
        classId: class6A.id,
        enrolledOn: "2026-01-12",
        createdByUserId: superTeacher.id,
      })
      .returning();
    students.push({ student: student!, enrollment: enrollment! });
  }

  return {
    school: school!,
    year: year!,
    classes: { class5A, class6A, class6B, inactive6C },
    standardId,
    subjects: { english: english!, maths: maths!, art: art! },
    users: { superTeacher, teacher1, teacher2, hod, lapsedTeacher },
    students,
  };
}

/** Removes everything created through the kit, children before parents. */
export async function cleanupKit() {
  if (schoolIds.length) {
    const sql = [
      "delete from student_exam_results where school_id = any($1)",
      "delete from examination_teacher_allocations where school_id = any($1)",
      "delete from examination_notification_events where school_id = any($1)",
      "delete from examination_deadline_changes where school_id = any($1)",
      "delete from examination_classes where school_id = any($1)",
      "delete from examination_subjects where school_id = any($1)",
      "delete from notifications where examination_id in (select id from examinations where school_id = any($1))",
      "delete from examination_configuration_snapshots where school_id = any($1)",
      "delete from examinations where school_id = any($1)",
      "delete from student_class_transfers where school_id = any($1)",
      "delete from student_enrollments where school_id = any($1)",
      "delete from students where school_id = any($1)",
      "delete from school_memberships where school_id = any($1)",
      "delete from subject_standard_settings where school_id = any($1)",
      "delete from school_subjects where school_id = any($1)",
      "delete from school_grade_boundaries where school_id = any($1)",
      "delete from academic_years where school_id = any($1)",
      "delete from school_classes where standard_id in (select id from school_standards where school_id = any($1))",
      "delete from school_standards where school_id = any($1)",
      "delete from school_departments where school_id = any($1)",
      "delete from audit_logs where school_id = any($1)",
      "delete from schools where id = any($1)",
    ];
    for (const statement of sql) await pool.query(statement, [schoolIds]);
  }
  if (userIds.length) {
    await pool.query("delete from notifications where user_id = any($1)", [userIds]);
    await pool.query("delete from audit_logs where actor_user_id = any($1)", [userIds]);
    await pool.query("delete from users where id = any($1)", [userIds]);
  }
}
