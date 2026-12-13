import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import {
  academicYearsTable, classesTable, db, departmentsTable, gradeBoundariesTable, standardsTable,
  studentEnrollmentsTable, studentExamResultsTable, studentsTable, subjectStandardSettingsTable, subjectsTable,
} from "@workspace/db";
import { createExamination, setResultsPublication } from "./examinationService";
import { parseSchoolDateTime } from "./examinationWindow";
import type { Fixture } from "./examinationTestKit";

export type Gender = "male" | "female" | "other" | "not_specified";
export type Marks = { eng: number | null; math: number | null; art: number | null };
export type Seed = { key: string; cls: "6A" | "6B" | "7A"; gender: Gender; marks: Marks };

/** Maximum marks per standard, deliberately different for Mathematics. Art is CAPA. */
export const MAX = { eng: { 6: 100, 7: 100 }, math: { 6: 100, 7: 80 }, art: { 6: 20, 7: 20 } } as const;

/** The marks used by the analysis tests: zeros, pending marks, different maxima, ties and every gender. */
export const SEEDS: Seed[] = [
  { key: "a1", cls: "6A", gender: "female", marks: { eng: 80, math: 70, art: 16 } },
  { key: "a2", cls: "6A", gender: "male", marks: { eng: 0, math: 40, art: 10 } },     // genuine zero
  { key: "a3", cls: "6A", gender: "other", marks: { eng: 50, math: 50, art: 10 } },
  { key: "a4", cls: "6A", gender: "male", marks: { eng: null, math: null, art: null } }, // nothing entered
  { key: "b1", cls: "6B", gender: "female", marks: { eng: 60, math: 60, art: 12 } },
  { key: "b2", cls: "6B", gender: "male", marks: { eng: 60, math: 60, art: null } },   // art pending
  { key: "b3", cls: "6B", gender: "female", marks: { eng: null, math: null, art: null } },
  { key: "c1", cls: "7A", gender: "male", marks: { eng: 90, math: 72, art: 18 } },     // 72/80 = 90%
  { key: "c2", cls: "7A", gender: "female", marks: { eng: 50, math: 40, art: 5 } },
  { key: "c3", cls: "7A", gender: "male", marks: { eng: 0, math: 0, art: 0 } },        // zeros everywhere, but entered
];

export async function buildAnalysisFixture(fx: Fixture) {
  const [std6, std7, std5] = [6, 7, 5].map((n) => fx.standardId(n));
  const classRows = await db
    .select({ id: classesTable.id, code: classesTable.code, standardId: classesTable.standardId })
    .from(classesTable).innerJoin(standardsTable, eq(classesTable.standardId, standardsTable.id))
    .where(eq(standardsTable.schoolId, fx.school.id));
  const class7A = classRows.find((c) => c.standardId === std7 && c.code === "A")!;
  await db.update(classesTable).set({ isActive: true }).where(eq(classesTable.id, class7A.id));
  const classIds = { "6A": fx.classes.class6A.id, "6B": fx.classes.class6B.id, "7A": class7A.id };

  // Subject configuration: Art is CAPA; Maths /80 in Standard 7.
  await db.update(subjectsTable).set({ isCapa: true }).where(eq(subjectsTable.id, fx.subjects.art.id));
  await db.update(subjectStandardSettingsTable).set({ maximumMarks: "80" }).where(eq(subjectStandardSettingsTable.subjectId, fx.subjects.maths.id));
  await db.update(subjectStandardSettingsTable).set({ maximumMarks: "100" }).where(eq(subjectStandardSettingsTable.standardId, std6));
  await db.insert(subjectStandardSettingsTable).values([
    { schoolId: fx.school.id, subjectId: fx.subjects.english.id, standardId: std7, maximumMarks: "100" },
    { schoolId: fx.school.id, subjectId: fx.subjects.maths.id, standardId: std7, maximumMarks: "80" },
    { schoolId: fx.school.id, subjectId: fx.subjects.art.id, standardId: std7, maximumMarks: "20" },
    { schoolId: fx.school.id, subjectId: fx.subjects.art.id, standardId: std6, maximumMarks: "20" },
  ]);
  // (std5 settings from the kit are not part of this examination.)
  void std5;

  // Students: the kit's two (not_specified, in 6A) are replaced by the seed list for clarity of the maths.
  const students = new Map<string, { studentId: string; enrollmentId: string }>();
  for (const seed of SEEDS) {
    const [student] = await db.insert(studentsTable).values({
      schoolId: fx.school.id, studentNumber: `AN-${randomUUID().slice(0, 8)}`, fullName: `Learner ${seed.key}`,
      gender: seed.gender, createdByUserId: fx.users.superTeacher.id,
    }).returning();
    const [enrollment] = await db.insert(studentEnrollmentsTable).values({
      schoolId: fx.school.id, studentId: student!.id, academicYearId: fx.year.id,
      standardId: seed.cls === "7A" ? std7 : std6, classId: classIds[seed.cls], enrolledOn: "2026-01-12",
      createdByUserId: fx.users.superTeacher.id,
    }).returning();
    students.set(seed.key, { studentId: student!.id, enrollmentId: enrollment!.id });
  }
  // The kit's own two students sit in 6A too; withdraw them so only the seeds are analysed.
  await db.update(studentEnrollmentsTable).set({ status: "withdrawn" }).where(eq(studentEnrollmentsTable.classId, fx.classes.class6A.id));
  for (const seed of SEEDS.filter((s) => s.cls === "6A")) {
    await db.update(studentEnrollmentsTable).set({ status: "active" }).where(eq(studentEnrollmentsTable.id, students.get(seed.key)!.enrollmentId));
  }
  const [upper] = await db.select().from(departmentsTable).where(eq(departmentsTable.name, "Upper Department"));
  return { classIds, students, std6, std7, class7A };
}

export const ymd = (local: string) => parseSchoolDateTime(local)!;

export async function createAnalysedExam(fx: Fixture, kit: Awaited<ReturnType<typeof buildAnalysisFixture>>, options: {
  name: string; yearId?: string; publish?: boolean; seeds?: Seed[]; studentMap?: Map<string, { studentId: string; enrollmentId: string }>; academicYearId?: string;
  classKeys?: Array<"6A" | "6B" | "7A">;
}) {
  const exam = await createExamination({
    schoolId: fx.school.id, actorUserId: fx.users.superTeacher.id, academicYearId: options.academicYearId ?? fx.year.id,
    name: options.name, markEntryOpensAt: ymd("2026-06-01T08:00"), markEntryClosesAt: ymd("2026-06-12T16:30"),
    classIds: (options.classKeys ?? ["6A", "6B", "7A"]).map((key) => kit.classIds[key]),
  });
  const subjectIds = { eng: fx.subjects.english.id, math: fx.subjects.maths.id, art: fx.subjects.art.id } as const;
  const map = options.studentMap ?? kit.students;
  for (const seed of options.seeds ?? SEEDS) {
    const ids = map.get(seed.key);
    if (!ids) continue;
    for (const subject of ["eng", "math", "art"] as const) {
      const value = seed.marks[subject];
      if (value === null) continue;
      await db.insert(studentExamResultsTable).values({
        schoolId: fx.school.id, studentId: ids.studentId, enrollmentId: ids.enrollmentId,
        academicYearId: options.academicYearId ?? fx.year.id, examinationId: exam.id, subjectId: subjectIds[subject],
        marksAwarded: String(value),
      });
    }
  }
  if (options.publish) await setResultsPublication({ schoolId: fx.school.id, examinationId: exam.id, actorUserId: fx.users.superTeacher.id, published: true });
  return exam;
}

// ───── Brute-force expectations, written independently of the analysis engine ─────
export type Cell = { seed: Seed; subject: "eng" | "math" | "art"; marks: number | null; max: number };
export function cellsFor(filter: (seed: Seed) => boolean, subject: "eng" | "math" | "art", seeds = SEEDS): Cell[] {
  return seeds.filter(filter).map((seed) => ({ seed, subject, marks: seed.marks[subject], max: MAX[subject][seed.cls === "7A" ? 7 : 6] }));
}
export function expectedSubject(cells: Cell[]) {
  const assessed = cells.filter((c) => c.marks !== null);
  const obtained = assessed.reduce((t, c) => t + (c.marks as number), 0);
  const possible = assessed.reduce((t, c) => t + c.max, 0);
  return {
    expected: cells.length, assessed: assessed.length, pending: cells.length - assessed.length,
    zero: assessed.filter((c) => c.marks === 0).length, obtained, possible,
    average: possible > 0 ? (obtained / possible) * 100 : null,
  };
}
export function expectedOverall(seeds: Seed[], includeCapa: boolean) {
  const subjects = (includeCapa ? ["eng", "math", "art"] : ["eng", "math"]) as Array<"eng" | "math" | "art">;
  const complete = seeds.filter((s) => subjects.every((sub) => s.marks[sub] !== null));
  let obtained = 0, possible = 0;
  for (const s of complete) for (const sub of subjects) { obtained += s.marks[sub] as number; possible += MAX[sub][s.cls === "7A" ? 7 : 6]; }
  return { assessed: complete.length, obtained, possible, average: possible > 0 ? (obtained / possible) * 100 : null };
}
export { gradeBoundariesTable };
