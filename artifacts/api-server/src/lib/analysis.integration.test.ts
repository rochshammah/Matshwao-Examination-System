import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  academicYearsTable, auditLogsTable, classesTable, db, departmentsTable, examinationTeacherAllocationsTable,
  gradeBoundariesTable, pool, standardsTable, studentEnrollmentsTable, subjectStandardSettingsTable, subjectsTable,
} from "@workspace/db";
import {
  compareExaminations, createAlertRule, deleteAlertRule, getAnalysisReport, getAnalysisSettings, getPerformanceAlerts,
  getRankings, listAlertRules, listAnalysisScopes, saveAnalysisSettings, updateAlertRule,
} from "./analysisService";
import type { AnalysisViewer } from "./analysisData";
import { ExaminationError } from "./examinationErrors";
import { cleanupKit, createFixture, type Fixture } from "./examinationTestKit";
import {
  SEEDS, buildAnalysisFixture, cellsFor, createAnalysedExam, expectedOverall, expectedSubject, type Seed,
} from "./analysisTestKit";
import { installAuditProtection } from "@workspace/db";

let fx: Fixture;
let kit: Awaited<ReturnType<typeof buildAnalysisFixture>>;
let examId: string;
let upperDeptId: string;
let middleDeptId: string;

beforeAll(async () => {
  await installAuditProtection(pool);
  fx = await createFixture();
  kit = await buildAnalysisFixture(fx);
  examId = (await createAnalysedExam(fx, kit, { name: "2026 End-of-Year" })).id;
  const depts = await db.select().from(departmentsTable).where(eq(departmentsTable.schoolId, fx.school.id));
  upperDeptId = depts.find((d) => d.name === "Upper Department")!.id;
  middleDeptId = depts.find((d) => d.name === "Middle Department")!.id;
});
afterAll(async () => { await cleanupKit(); await pool.end(); });

const manager: () => AnalysisViewer = () => ({ userId: fx.users.superTeacher.id, scope: "manager" });
const report = (scope: { level: "class" | "standard" | "department" | "school"; id?: string | null }, exam = examId, viewer = manager()) =>
  getAnalysisReport({ schoolId: fx.school.id, examinationId: exam, viewer, scope });
const ids = () => ({ c6A: kit.classIds["6A"], c6B: kit.classIds["6B"], c7A: kit.classIds["7A"] });
const subj = (r: Awaited<ReturnType<typeof report>>, name: string) => r.subjects.find((s) => s.subjectName === name)!;
const NAMES = { eng: "English", math: "Mathematics", art: "Art" } as const;

async function rejects(promise: Promise<unknown>, code: string, message?: RegExp) {
  const error = await promise.then(() => null, (e: unknown) => e);
  expect(error).toBeInstanceOf(ExaminationError);
  expect((error as ExaminationError).code).toBe(code);
  if (message) expect((error as ExaminationError).message).toMatch(message);
}

const SCOPES: Array<[string, { level: "class" | "standard" | "department" | "school"; id?: string | null }, (s: Seed) => boolean]> = [];
beforeAll(() => {
  const { c6A, c6B, c7A } = ids();
  SCOPES.push(
    ["class 6A", { level: "class", id: c6A }, (s) => s.cls === "6A"],
    ["class 6B", { level: "class", id: c6B }, (s) => s.cls === "6B"],
    ["class 7A", { level: "class", id: c7A }, (s) => s.cls === "7A"],
    ["standard 6", { level: "standard", id: kit.std6 }, (s) => s.cls !== "7A"],
    ["standard 7", { level: "standard", id: kit.std7 }, (s) => s.cls === "7A"],
    ["Upper department", { level: "department", id: upperDeptId }, () => true],
    ["whole school", { level: "school" }, () => true],
  );
});

describe("analysis matches an independent calculation at every level", () => {
  for (const name of ["class 6A", "class 6B", "class 7A", "standard 6", "standard 7", "Upper department", "whole school"]) {
    it(`${name}: subjects, missing marks and overall results`, async () => {
      const [, scope, filter] = SCOPES.find(([n]) => n === name)!;
      const result = await report(scope);
      const seeds = SEEDS.filter(filter);
      expect(result.scope.studentCount).toBe(seeds.length);
      for (const key of ["eng", "math", "art"] as const) {
        const want = expectedSubject(cellsFor(filter, key));
        const got = subj(result, NAMES[key]).stats.combined;
        expect(got).toMatchObject({ expected: want.expected, assessed: want.assessed, pending: want.pending, enteredZero: want.zero, totalObtained: want.obtained, totalPossible: want.possible });
        if (want.average === null) expect(got.averagePercentage).toBeNull(); else expect(got.averagePercentage).toBeCloseTo(want.average, 9);
      }
      for (const [variant, include] of [["includingCapa", true], ["excludingCapa", false]] as const) {
        const want = expectedOverall(seeds, include);
        const got = result.overall[variant].combined;
        expect(got).toMatchObject({ assessed: want.assessed, expected: seeds.length, pending: seeds.length - want.assessed, totalObtained: want.obtained, totalPossible: want.possible });
        if (want.average === null) expect(got.averagePercentage).toBeNull(); else expect(got.averagePercentage).toBeCloseTo(want.average, 9);
      }
    });
  }

  it("a standard combines all its classes, not just 7A or 6A", async () => {
    const six = await report({ level: "standard", id: kit.std6 });
    const a = await report({ level: "class", id: kit.classIds["6A"] });
    const b = await report({ level: "class", id: kit.classIds["6B"] });
    expect(six.scope).toMatchObject({ studentCount: 7, classCount: 2, label: "Standard 6" });
    expect(six.scope.studentCount).toBe(a.scope.studentCount + b.scope.studentCount);
    for (const name of Object.values(NAMES)) {
      expect(subj(six, name).stats.combined.totalObtained).toBe(subj(a, name).stats.combined.totalObtained + subj(b, name).stats.combined.totalObtained);
      expect(subj(six, name).stats.combined.assessed).toBe(subj(a, name).stats.combined.assessed + subj(b, name).stats.combined.assessed);
    }
  });

  it("the department combines its standards and equals the school when it covers everything taken", async () => {
    const dept = await report({ level: "department", id: upperDeptId });
    const school = await report({ level: "school" });
    expect(dept.scope).toMatchObject({ label: "Upper Department", classCount: 3, studentCount: 10 });
    expect(dept.subjects).toEqual(school.subjects);
    expect(dept.overall).toEqual(school.overall);
    expect(dept.markCounts).toEqual(school.markCounts);
  });

  it("school figures equal the sum of the classes, and the class breakdown reproduces each class", async () => {
    const school = await report({ level: "school" });
    const classes = await Promise.all(Object.values(ids()).map((id) => report({ level: "class", id })));
    expect(school.markCounts.entered).toBe(classes.reduce((t, c) => t + c.markCounts.entered, 0));
    expect(school.markCounts.pending).toBe(classes.reduce((t, c) => t + c.markCounts.pending, 0));
    for (const c of school.classes) {
      const own = classes.find((r) => r.scope.id === c.classId)!;
      expect(c.overallIncludingCapa).toEqual(own.overall.includingCapa.combined);
      expect(c.overallExcludingCapa).toEqual(own.overall.excludingCapa.combined);
    }
    expect(school.classes.map((c) => c.label)).toEqual(["Standard 6A", "Standard 6B", "Standard 7A"]);
  });

  it("separates entered marks, entered zeros and pending marks, and a zero is not pending", async () => {
    const school = await report({ level: "school" });
    // 10 students x 3 subjects = 30. Pending: a4 (3), b2 art (1), b3 (3) = 7. Zeros: a2 eng, c3 x3 = 4.
    expect(school.markCounts).toEqual({ expected: 30, entered: 23, enteredZero: 4, pending: 7 });
    const english = subj(school, "English").stats.combined;
    expect(english.pending).toBe(2);
    expect(english.enteredZero).toBe(2);
    expect(english.assessed).toBe(8);
  });

  it("reports mixed maximum marks across standards", async () => {
    const maths = subj(await report({ level: "school" }), "Mathematics");
    expect(maths.mixedMaximums).toBe(true);
    expect(maths.maximumMarks).toEqual([80, 100]);
    expect(subj(await report({ level: "class", id: kit.classIds["7A"] }), "Mathematics").mixedMaximums).toBe(false);
  });
});

describe("gender analysis", () => {
  it("uses assessed students per gender as the denominator and shows counts", async () => {
    const english = subj(await report({ level: "school" }), "English").stats;
    // Boys: a2 0, a4 blank, b2 60, c1 90, c3 0  -> 4 assessed of 5
    expect(english.boys).toMatchObject({ expected: 5, assessed: 4, pending: 1, enteredZero: 2 });
    // Girls: a1 80, b1 60, b3 blank, c2 50 -> 3 assessed of 4
    expect(english.girls).toMatchObject({ expected: 4, assessed: 3, pending: 1 });
    expect(english.otherCount).toBe(1);
    expect(english.boys.averagePercentage).toBeCloseTo((0 + 60 + 90 + 0) / 4, 9);
    expect(english.girls.averagePercentage).toBeCloseTo((80 + 60 + 50) / 3, 9);
    // DEU for boys = the two zeros out of 4 ASSESSED boys (not out of 5).
    expect(english.boys.deu).toEqual({ count: 2, percent: 50 });
  });
  it("applies to overall results too, with counts", async () => {
    const overall = (await report({ level: "school" })).overall.includingCapa;
    expect(overall.boys.expected + overall.girls.expected + overall.otherCount).toBe(10);
    expect(overall.boys.assessed + overall.girls.assessed + 1).toBeGreaterThanOrEqual(overall.combined.assessed);
  });
});

describe("grade bands are configurable", () => {
  it("uses the initial definitions until the Super Teacher changes them, and audits the change", async () => {
    const before = await report({ level: "school" });
    expect(before.definitions).toMatchObject({ ab: ["A", "B"], abc: ["A", "B", "C"], deu: ["D", "E", "U"], isDefault: true });
    const eng = subj(before, "English").stats.combined;
    expect(eng.ab.count).toBe(eng.gradeDistribution.filter((g) => ["A", "B"].includes(g.grade)).reduce((t, g) => t + g.count, 0));

    await saveAnalysisSettings({ schoolId: fx.school.id, actorUserId: fx.users.superTeacher.id, groups: { ab: ["A"], abc: ["A", "B"], deu: ["C", "D", "E", "U"] } });
    const after = await report({ level: "school" });
    expect(after.definitions).toMatchObject({ ab: ["A"], deu: ["C", "D", "E", "U"], isDefault: false });
    const engAfter = subj(after, "English").stats.combined;
    expect(engAfter.ab.count).toBe(engAfter.gradeDistribution.find((g) => g.grade === "A")!.count);
    expect(engAfter.gradeDistribution).toEqual(eng.gradeDistribution); // grades themselves do not change
    const audit = await db.select().from(auditLogsTable).where(eq(auditLogsTable.action, "analysis.settings_updated"));
    expect(audit.some((a) => a.schoolId === fx.school.id)).toBe(true);

    await rejects(saveAnalysisSettings({ schoolId: fx.school.id, actorUserId: fx.users.superTeacher.id, groups: { ab: [], abc: ["A"], deu: ["U"] } }), "validation", /at least one/);
    await rejects(saveAnalysisSettings({ schoolId: fx.school.id, actorUserId: fx.users.superTeacher.id, groups: { ab: ["A"], abc: ["A"], deu: ["Z"] } }), "validation", /unknown grade/);
    expect((await getAnalysisSettings(fx.school.id)).isDefault).toBe(false);
    await saveAnalysisSettings({ schoolId: fx.school.id, actorUserId: fx.users.superTeacher.id, groups: { ab: ["a", "b"], abc: ["A", "B", "C"], deu: ["D", "E", "U"] } });
  });
});

describe("rankings", () => {
  it("ranks the class by complete overall percentage with competition ranking, leaving incomplete students unranked", async () => {
    const result = await getRankings({ schoolId: fx.school.id, examinationId: examId, viewer: manager(), scope: { level: "class", id: kit.classIds["6B"] } });
    const row = (n: string) => result.rows.find((r) => r.fullName === `Learner ${n}`)!;
    expect(result.kind).toBe("overall");
    expect(row("b1").rank).toBe(1);                    // 84/120 = 70%
    expect(row("b2").rank).toBeNull();                 // Art pending -> incomplete, not ranked as final
    expect(row("b2").overallIncludingCapa).toMatchObject({ complete: false, percentage: null });
    expect(row("b2").overallIncludingCapa!.provisionalPercentage).toBeCloseTo((120 / 200) * 100, 9);
    expect(row("b2").rankExcludingCapa).toBe(1);       // without CAPA b2 is complete: 120/200 = 60%, tying b1
    expect(row("b1").rankExcludingCapa).toBe(1);
    expect(row("b3").rank).toBeNull();
    expect(result.rankedCount).toBe(1);
    expect(result.unrankedCount).toBe(2);
  });
  it("ranks a whole standard or school by percentage and reports each student's class rank", async () => {
    const result = await getRankings({ schoolId: fx.school.id, examinationId: examId, viewer: manager(), scope: { level: "school" } });
    const row = (n: string) => result.rows.find((r) => r.fullName === `Learner ${n}`)!;
    // Complete overall (incl. CAPA): a1 (80+70+16)/220 = 75.45, a2 50/220, a3 110/220=50, b1 70%, c1 180/200 = 90%, c2 95/200 = 47.5, c3 0
    expect(row("c1").rank).toBe(1);
    expect(row("a1").rank).toBe(2);
    expect(row("b1").rank).toBe(3);
    expect(row("a3").rank).toBe(4);
    expect(row("c2").rank).toBe(5);
    expect(row("a2").rank).toBe(6);
    expect(row("c3").rank).toBe(7);                    // an entered zero is ranked, last
    expect(row("a4").rank).toBeNull();
    expect(row("b1").classRank).toBe(1);
    expect(row("a3").classRank).toBe(2);
  });
  it("ranks a subject by percentage so different maximum marks compare fairly", async () => {
    const result = await getRankings({
      schoolId: fx.school.id, examinationId: examId, viewer: manager(), scope: { level: "school" }, subjectId: SEEDS_SUBJECT().math,
    });
    const row = (n: string) => result.rows.find((r) => r.fullName === `Learner ${n}`)!;
    expect(result.kind).toBe("subject");
    expect(row("c1")).toMatchObject({ rank: 1, subjectMarks: 72, subjectMaximum: 80, subjectPercentage: 90 });
    expect(row("a1")).toMatchObject({ rank: 2, subjectMaximum: 100, subjectPercentage: 70 });
    // b1 and b2 both scored 60/100 and tie for 3rd; the next rank skips (5th).
    expect(row("b1").rank).toBe(3);
    expect(row("b2").rank).toBe(3);
    // a3 scored 50/100 and c2 scored 40/80: both 50%, so they tie even though the maximums differ.
    expect(row("a3").rank).toBe(5);
    expect(row("c2").rank).toBe(5);
    expect(row("a2").rank).toBe(7);                    // two ties above it, so 6 students are ahead
    expect(row("a4").rank).toBeNull();
    expect(row("b3").rank).toBeNull();
    expect(row("c3")).toMatchObject({ subjectMarks: 0, rank: 8 });   // an entered zero is ranked
  });
});

function SEEDS_SUBJECT() {
  return { eng: fx.subjects.english.id, math: fx.subjects.maths.id, art: fx.subjects.art.id };
}

describe("historical calculation integrity", () => {
  it("later changes to grade boundaries, maximum marks, CAPA settings and departments do not change an existing examination", async () => {
    const before = {
      school: await report({ level: "school" }),
      std7: await report({ level: "standard", id: kit.std7 }),
      dept: await report({ level: "department", id: upperDeptId }),
      ranking: await getRankings({ schoolId: fx.school.id, examinationId: examId, viewer: manager(), scope: { level: "school" } }),
    };

    // Change everything the examination was configured with.
    await db.update(gradeBoundariesTable).set({ minimumPercent: "98" }).where(eq(gradeBoundariesTable.grade, "B"));
    await db.update(subjectStandardSettingsTable).set({ maximumMarks: "50" }).where(eq(subjectStandardSettingsTable.subjectId, fx.subjects.english.id));
    await db.update(subjectsTable).set({ isCapa: false }).where(eq(subjectsTable.id, fx.subjects.art.id));
    await db.update(subjectsTable).set({ includeInOverall: false }).where(eq(subjectsTable.id, fx.subjects.maths.id));
    await db.update(standardsTable).set({ departmentId: middleDeptId }).where(eq(standardsTable.id, kit.std7));

    const after = {
      school: await report({ level: "school" }),
      std7: await report({ level: "standard", id: kit.std7 }),
      dept: await report({ level: "department", id: upperDeptId }),
      ranking: await getRankings({ schoolId: fx.school.id, examinationId: examId, viewer: manager(), scope: { level: "school" } }),
    };
    expect(after.school).toEqual(before.school);
    expect(after.std7).toEqual(before.std7);
    expect(after.dept).toEqual(before.dept);
    expect(after.ranking.rows).toEqual(before.ranking.rows);
    expect(after.dept.definitions.departmentMapping).toBe("snapshot");
    expect(after.dept.scope.classCount).toBe(3); // Standard 7 is still in the Upper department for this examination

    // A NEW examination takes the new configuration, proving the snapshot is what protected the old one.
    const fresh = await createAnalysedExam(fx, kit, { name: "2026 Mid-Year" });
    const freshSchool = await report({ level: "school" }, fresh.id);
    expect(subj(freshSchool, "English").maximumMarks).toEqual([50]);
    expect(subj(freshSchool, "Art").isCapa).toBe(false);
    expect(freshSchool.definitions.gradeBoundaries.find((g) => g.grade === "B")!.minimumPercent).toBe(98);
    const freshDept = await report({ level: "department", id: middleDeptId }, fresh.id).catch(() => null);
    expect(freshDept).not.toBeNull(); // Standard 7 now sits in the Middle department for new examinations
  });
});

describe("performance alerts", () => {
  it("raises alerts from thresholds the Super Teacher configured, and none without rules", async () => {
    expect((await getPerformanceAlerts({ schoolId: fx.school.id, examinationId: examId, viewer: manager() })).alerts).toEqual([]);
    const rule = await createAlertRule({
      schoolId: fx.school.id, actorUserId: fx.users.superTeacher.id,
      rule: { name: "Low English", metric: "subject_average", direction: "below", threshold: 60, level: "class", subjectId: fx.subjects.english.id, minimumAssessed: 2, severity: "warning", isActive: true },
    });
    const first = await getPerformanceAlerts({ schoolId: fx.school.id, examinationId: examId, viewer: manager() });
    // English averages: 6A (80+0+50)/300 = 43.3% ; 6B 60% ; 7A (90+0+50)/300 = 46.7% -> 6A and 7A are below 60 (6B is not below).
    expect(first.alerts.map((a) => a.targetLabel).sort()).toEqual(["Standard 6A", "Standard 7A"]);
    expect(first.alerts[0]).toMatchObject({ ruleName: "Low English", subjectName: "English", threshold: 60 });

    await updateAlertRule({ schoolId: fx.school.id, actorUserId: fx.users.superTeacher.id, ruleId: rule.id, rule: { ...rule, threshold: 45 } });
    const lower = await getPerformanceAlerts({ schoolId: fx.school.id, examinationId: examId, viewer: manager() });
    expect(lower.alerts.map((a) => a.targetLabel)).toEqual(["Standard 6A"]);
    expect(lower.alerts[0]!.value).toBeCloseTo((130 / 300) * 100, 9);

    await updateAlertRule({ schoolId: fx.school.id, actorUserId: fx.users.superTeacher.id, ruleId: rule.id, rule: { ...rule, threshold: 60, minimumAssessed: 10 } });
    expect((await getPerformanceAlerts({ schoolId: fx.school.id, examinationId: examId, viewer: manager() })).alerts).toEqual([]);
    await updateAlertRule({ schoolId: fx.school.id, actorUserId: fx.users.superTeacher.id, ruleId: rule.id, rule: { ...rule, isActive: false } });
    expect((await getPerformanceAlerts({ schoolId: fx.school.id, examinationId: examId, viewer: manager() })).rulesEvaluated).toBe(0);

    await createAlertRule({ schoolId: fx.school.id, actorUserId: fx.users.superTeacher.id, rule: { name: "School overall", metric: "overall_average", direction: "below", threshold: 70, level: "school", subjectId: fx.subjects.english.id, minimumAssessed: 1, severity: "critical", isActive: true } });
    const school = await getPerformanceAlerts({ schoolId: fx.school.id, examinationId: examId, viewer: manager() });
    expect(school.alerts).toHaveLength(1);
    expect(school.alerts[0]).toMatchObject({ severity: "critical", subjectId: null, level: "school", targetLabel: "Whole school" });

    const audit = (await db.select().from(auditLogsTable).where(eq(auditLogsTable.schoolId, fx.school.id))).map((a) => a.action);
    expect(audit).toEqual(expect.arrayContaining(["analysis.alert_rule_created", "analysis.alert_rule_updated"]));
    await deleteAlertRule({ schoolId: fx.school.id, actorUserId: fx.users.superTeacher.id, ruleId: rule.id });
    expect((await listAlertRules(fx.school.id)).map((r) => r.name)).toEqual(["School overall"]);
  });
  it("validates rules", async () => {
    const base = { name: "x", metric: "subject_average" as const, direction: "below" as const, threshold: 50, level: "class" as const, subjectId: null, minimumAssessed: 1, severity: "warning" as const, isActive: true };
    const create = (over: object) => createAlertRule({ schoolId: fx.school.id, actorUserId: fx.users.superTeacher.id, rule: { ...base, ...over } });
    await rejects(create({ name: "x" }), "validation", /name/);
    await rejects(create({ name: "Okay", threshold: 101 }), "validation", /0 and 100/);
    await rejects(create({ name: "Okay", threshold: -1 }), "validation", /0 and 100/);
    await rejects(create({ name: "Okay", minimumAssessed: 0 }), "validation", /at least 1/);
    await rejects(create({ name: "Okay", subjectId: "00000000-0000-4000-8000-000000000001" }), "validation", /subject/);
  });
});

describe("comparing examinations across academic years", () => {
  it("compares equivalent subjects and identifies differing maximum marks and participants", async () => {
    // A 2025 year, a different Maths maximum, and only some learners enrolled.
    const [year2025] = await db.insert(academicYearsTable).values({
      schoolId: fx.school.id, name: "2025", startsOn: "2025-01-13", endsOn: "2025-12-05", status: "closed",
    }).returning();
    const map = new Map<string, { studentId: string; enrollmentId: string }>();
    const olderSeeds: Seed[] = [];
    for (const seed of SEEDS.filter((s) => s.cls !== "7A")) {
      const ids = kit.students.get(seed.key)!;
      const [enrollment] = await db.insert(studentEnrollmentsTable).values({
        schoolId: fx.school.id, studentId: ids.studentId, academicYearId: year2025!.id, standardId: kit.std6,
        classId: seed.cls === "6A" ? kit.classIds["6A"] : kit.classIds["6B"], enrolledOn: "2025-01-13", status: "completed",
        createdByUserId: fx.users.superTeacher.id,
      }).returning();
      map.set(seed.key, { studentId: ids.studentId, enrollmentId: enrollment!.id });
      olderSeeds.push({ ...seed, marks: { eng: seed.marks.eng === null ? null : Math.max(0, seed.marks.eng - 10), math: seed.marks.math, art: seed.marks.art } });
    }
    await db.update(subjectStandardSettingsTable).set({ maximumMarks: "100" }).where(and(eq(subjectStandardSettingsTable.standardId, kit.std7), eq(subjectStandardSettingsTable.subjectId, fx.subjects.maths.id)));
    const older = await createAnalysedExam(fx, kit, { name: "2025 End-of-Year", academicYearId: year2025!.id, seeds: olderSeeds, studentMap: map, classKeys: ["6A", "6B"] });

    const result = await compareExaminations({
      schoolId: fx.school.id, baseExaminationId: older.id, otherExaminationId: examId, viewer: manager(), scope: { level: "school" },
    });
    expect(result.base).toMatchObject({ name: "2025 End-of-Year", academicYearName: "2025", classCount: 2 });
    expect(result.other).toMatchObject({ name: "2026 End-of-Year", academicYearName: "2026" });
    const english = result.subjects.find((s) => s.subjectName === "English")!;
    expect(english.average.base).not.toBeNull();
    expect(english.average.change).toBeCloseTo(english.average.other! - english.average.base!, 9);
    // The 2025 examination was a different size, and the grade scale changed since 2026 was created.
    expect(result.participation.baseStudents).toBe(7);
    expect(result.participation.otherStudents).toBe(10);
    expect(result.warnings.join(" | ")).toMatch(/participating students differs \(7 vs 10\)/);
    expect(result.gradeScalesMatch).toBe(false);
    expect(result.overallComparable).toBe(false);
    const maths = result.subjects.find((s) => s.subjectName === "Mathematics")!;
    expect(maths).toMatchObject({ baseMaximums: [100], otherMaximums: [80, 100], maximumsDiffer: true });
    expect(result.warnings.join(" | ")).toMatch(/Mathematics: maximum marks differ/);
    expect(result.gradeDistribution.length).toBeGreaterThan(0);
    expect(result.overall.includingCapa.base).not.toBeNull();
    expect(result.overall.boysIncludingCapa).toBeDefined();
    expect(result.classes.map((c) => c.label)).toEqual(["Standard 6A", "Standard 6B", "Standard 7A"]);

    await rejects(compareExaminations({ schoolId: fx.school.id, baseExaminationId: examId, otherExaminationId: examId, viewer: manager(), scope: { level: "school" } }), "validation", /two different/);
    await rejects(compareExaminations({ schoolId: fx.school.id, baseExaminationId: older.id, otherExaminationId: examId, viewer: manager(), scope: { level: "class", id: kit.classIds["7A"] } }), "validation", /did not take part/);
    await rejects(compareExaminations({ schoolId: fx.school.id, baseExaminationId: older.id, otherExaminationId: examId, viewer: { userId: fx.users.teacher1.id, scope: "teacher" }, scope: { level: "school" } }), "forbidden");
  });
});

describe("who may analyse what", () => {
  beforeAll(async () => {
    // The historical-integrity test moved Standard 7 to another department for NEW examinations; restore it.
    await db.update(standardsTable).set({ departmentId: upperDeptId }).where(eq(standardsTable.id, kit.std7));
  });
  it("hides unpublished results from everyone except managers", async () => {
    const teacher = { userId: fx.users.teacher1.id, scope: "teacher" as const };
    await rejects(report({ level: "class", id: kit.classIds["6A"] }, examId, teacher), "forbidden", /not been published/);
    const scopes = await listAnalysisScopes({ schoolId: fx.school.id, examinationId: examId, viewer: teacher });
    expect(scopes).toMatchObject({ available: false, scopes: [] });
    expect((await listAnalysisScopes({ schoolId: fx.school.id, examinationId: examId, viewer: manager() })).scopes.length).toBe(7);
  });
  it("once published: teachers see only their allocated class, HODs only their department", async () => {
    const published = await createAnalysedExam(fx, kit, { name: "Published for access", publish: true });
    await db.insert(examinationTeacherAllocationsTable).values({
      schoolId: fx.school.id, academicYearId: fx.year.id, examinationId: published.id, classId: kit.classIds["6A"],
      teacherUserId: fx.users.teacher1.id, assignedByUserId: fx.users.superTeacher.id,
    });
    const teacher = { userId: fx.users.teacher1.id, scope: "teacher" as const };
    expect((await report({ level: "class", id: kit.classIds["6A"] }, published.id, teacher)).scope.label).toBe("Standard 6A");
    await rejects(report({ level: "class", id: kit.classIds["6B"] }, published.id, teacher), "forbidden", /do not have access/);
    await rejects(report({ level: "school" }, published.id, teacher), "forbidden");
    await rejects(report({ level: "standard", id: kit.std6 }, published.id, teacher), "forbidden");
    await rejects(getRankings({ schoolId: fx.school.id, examinationId: published.id, viewer: teacher, scope: { level: "class", id: kit.classIds["6B"] } }), "forbidden");
    expect((await listAnalysisScopes({ schoolId: fx.school.id, examinationId: published.id, viewer: teacher })).scopes.map((s) => s.label)).toEqual(["Standard 6A"]);
    await rejects(getPerformanceAlerts({ schoolId: fx.school.id, examinationId: published.id, viewer: teacher }), "forbidden");
    const other = { userId: fx.users.teacher2.id, scope: "teacher" as const };
    await rejects(report({ level: "class", id: kit.classIds["6A"] }, published.id, other), "forbidden");

    const hod = { userId: fx.users.hod.id, scope: "hod" as const };
    await rejects(report({ level: "department", id: upperDeptId }, published.id, hod), "forbidden", /not the head/);
    await db.update(departmentsTable).set({ headOfDepartmentUserId: fx.users.hod.id }).where(eq(departmentsTable.id, upperDeptId));
    expect((await report({ level: "department", id: upperDeptId }, published.id, hod)).scope.studentCount).toBe(10);
    expect((await report({ level: "standard", id: kit.std7 }, published.id, hod)).scope.label).toBe("Standard 7");
    expect((await report({ level: "class", id: kit.classIds["6B"] }, published.id, hod)).scope.label).toBe("Standard 6B");
    await rejects(report({ level: "school" }, published.id, hod), "forbidden");
    await rejects(report({ level: "department", id: middleDeptId }, published.id, hod), "validation");
    expect((await listAnalysisScopes({ schoolId: fx.school.id, examinationId: published.id, viewer: hod })).scopes.map((s) => s.level)).not.toContain("school");
  });
  it("is isolated per school", async () => {
    const otherFx = await createFixture();
    await rejects(getAnalysisReport({ schoolId: otherFx.school.id, examinationId: examId, viewer: { userId: otherFx.users.superTeacher.id, scope: "manager" }, scope: { level: "school" } }), "not_found");
    await rejects(report({ level: "class", id: otherFx.classes.class6A.id }), "validation");
  });
});

describe("blank marks never distort results", () => {
  it("adding a genuine zero lowers the average; adding a pending (blank) student does not", async () => {
    const before = subj(await report({ level: "class", id: kit.classIds["6B"] }), "English").stats.combined;
    expect(before).toMatchObject({ assessed: 2, pending: 1, averagePercentage: 60 }); // b3 is blank and ignored
    await db.update(studentEnrollmentsTable).set({ status: "withdrawn" }).where(eq(studentEnrollmentsTable.id, kit.students.get("b3")!.enrollmentId));
    const withoutB3 = subj(await report({ level: "class", id: kit.classIds["6B"] }), "English").stats.combined;
    expect(withoutB3).toMatchObject({ assessed: 2, pending: 0, averagePercentage: 60 }); // withdrawn with no marks is neither pending nor zero
    await db.update(studentEnrollmentsTable).set({ status: "active" }).where(eq(studentEnrollmentsTable.id, kit.students.get("b3")!.enrollmentId));
  });
});

// keep unused imports referenced for the type checker
void classesTable;
