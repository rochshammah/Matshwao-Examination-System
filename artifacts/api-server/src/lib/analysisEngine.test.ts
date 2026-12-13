import { describe, expect, it } from "vitest";
import {
  DEFAULT_GRADE_GROUPS, analyseScope, buildStudentRecords, compareAnalyses, competitionRanks, evaluateAlerts,
  marksKey, rankOverall, rankSubject, summarizeEntries,
  type AnalysisConfig, type AnalysisStudent, type Gender, type SnapshotSubject,
} from "./analysisEngine";

const boundaries = [
  { grade: "A", minimumPercent: 80 }, { grade: "B", minimumPercent: 65 }, { grade: "C", minimumPercent: 50 },
  { grade: "D", minimumPercent: 40 }, { grade: "E", minimumPercent: 30 }, { grade: "U", minimumPercent: 0 },
];
const sub = (id: string, std: string, max: number, extra: Partial<SnapshotSubject> = {}): SnapshotSubject =>
  ({ subjectId: id, subjectName: id.toUpperCase(), standardId: std, maximumMarks: max, isCapa: false, includeInOverall: true, ...extra });

// Standard 6: English /100, Maths /50, Art (CAPA) /20, PE /10 (not in the overall).
// Standard 7: English /100, Maths /100 (a different maximum), Art (CAPA) /20.
const config: AnalysisConfig = {
  gradeBoundaries: boundaries,
  subjects: [
    sub("eng", "s6", 100), sub("maths", "s6", 50), sub("art", "s6", 20, { isCapa: true }), sub("pe", "s6", 10, { includeInOverall: false }),
    sub("eng", "s7", 100), sub("maths", "s7", 100), sub("art", "s7", 20, { isCapa: true }),
  ],
};
const student = (id: string, gender: Gender, classId: string, standardId: string, departmentId = "dept"): AnalysisStudent =>
  ({ studentId: id, enrollmentId: `e-${id}`, studentNumber: id, fullName: id.toUpperCase(), gender, classId, standardId, departmentId });
const students = [
  student("s1", "female", "6A", "s6"), student("s2", "male", "6A", "s6"), student("s3", "female", "6A", "s6"),
  student("s4", "male", "6A", "s6"), student("s5", "male", "6A", "s6"),
  student("s6", "female", "6B", "s6"),
  student("s7", "male", "7A", "s7"), student("s8", "other", "7A", "s7"),
];
const M = (rows: Record<string, Record<string, number | null>>) => {
  const map = new Map<string, number | null>();
  for (const [sid, subjects] of Object.entries(rows)) for (const [subject, value] of Object.entries(subjects)) map.set(marksKey(`e-${sid}`, subject), value);
  return map;
};
const marks = M({
  s1: { eng: 90, maths: 45, art: 18, pe: 9 },        // incl 153/170 = 90%, excl 135/150 = 90%
  s2: { eng: 0, maths: 25, art: 10, pe: 5 },         // genuine ZERO in English: incl 35/170, excl 25/150
  s3: { eng: 60, maths: null, art: 20, pe: null },   // Maths pending -> overall incomplete
  s4: {},                                            // nothing entered
  s5: { eng: 60, maths: 30, art: 10, pe: 5 },        // incl 100/170, excl 90/150 = 60%
  s6: { eng: 60, maths: 30, art: 10, pe: 5 },        // identical to s5 -> tie
  s7: { eng: 75, maths: 75, art: 15 },               // 165/220 = 75%, excl 150/200 = 75%
  s8: { eng: 50, maths: 100, art: 5 },               // 155/220, excl 150/200 = 75%
});
const records = buildStudentRecords(students, config, marks);
const rec = (id: string) => records.find((r) => r.student.studentId === id)!;
const close = (a: number | null, b: number) => { expect(a).not.toBeNull(); expect(a!).toBeCloseTo(b, 9); };

describe("student overall results", () => {
  it("is total obtained / total possible x 100 using each subject's configured maximum", () => {
    expect(rec("s1").including).toMatchObject({ totalObtained: 153, totalPossible: 170, complete: true });
    close(rec("s1").including.percentage, 90);
    expect(rec("s7").including).toMatchObject({ totalObtained: 165, totalPossible: 220 });
    close(rec("s7").including.percentage, 75);
  });
  it("excluding CAPA removes CAPA from BOTH the marks obtained and the maximum, never subtracting percentages", () => {
    expect(rec("s2").excluding).toMatchObject({ totalObtained: 25, totalPossible: 150 });
    close(rec("s2").excluding.percentage, (25 / 150) * 100);
    // The naive "subtract the CAPA percentage" shortcut would give a different (wrong) answer.
    const naive = (35 / 170) * 100 - (10 / 20) * 100;
    expect(Math.abs((rec("s2").excluding.percentage ?? 0) - naive)).toBeGreaterThan(1);
  });
  it("ignores subjects that are not included in the overall", () => {
    expect(rec("s1").including.totalPossible).toBe(170); // PE /10 is not counted
  });
  it("treats a genuine zero as assessed and a blank as pending", () => {
    expect(rec("s2").including).toMatchObject({ complete: true, totalObtained: 35 });
    expect(rec("s2").subjects.find((s) => s.subject.subjectId === "eng")).toMatchObject({ marks: 0, percentage: 0, grade: "U" });
    expect(rec("s3").including).toMatchObject({ complete: false, percentage: null, pendingSubjects: 1 });
    expect(rec("s3").subjects.find((s) => s.subject.subjectId === "maths")).toMatchObject({ marks: null, percentage: null, grade: null });
    expect(rec("s4").including).toMatchObject({ complete: false, subjectsCounted: 0 });
  });
  it("only requires non-CAPA subjects for the excluding-CAPA result, and grades with the examination's boundaries", () => {
    const noArt = M({ x: { eng: 60, maths: 30, art: null } });
    const [r] = buildStudentRecords([student("x", "male", "6A", "s6")], config, noArt);
    expect(r!.including.complete).toBe(false);
    expect(r!.excluding.complete).toBe(true);
    close(r!.excluding.percentage, 60);
    expect(r!.excluding.grade).toBe("C");
    expect(rec("s1").including.grade).toBe("A");
  });
});

describe("subject analysis", () => {
  const scope = analyseScope(students.filter((s) => s.classId === "6A"), config, marks);
  const eng = scope.subjects.find((s) => s.subjectId === "eng")!.stats;
  const maths = scope.subjects.find((s) => s.subjectId === "maths")!.stats;

  it("counts assessed, zero and pending separately and uses assessed students as the denominator", () => {
    // English in 6A: 90, 0, 60, (blank), 60
    expect(eng.combined).toMatchObject({ expected: 5, assessed: 4, enteredZero: 1, pending: 1, totalObtained: 210, totalPossible: 400 });
    close(eng.combined.averagePercentage, 52.5);
    expect(eng.combined.highest).toMatchObject({ marks: 90, percentage: 90 });
    expect(eng.combined.lowest).toMatchObject({ marks: 0, percentage: 0 });
  });
  it("buckets grades from A to U and reports AB, ABC and DEU as percentages of assessed students", () => {
    const counts = Object.fromEntries(eng.combined.gradeDistribution.map((g) => [g.grade, g.count]));
    expect(counts).toEqual({ A: 1, B: 0, C: 2, D: 0, E: 0, U: 1 }); // 90 -> A, 60 and 60 -> C, 0 -> U
    expect(eng.combined.gradeDistribution.map((g) => g.grade)).toEqual(["A", "B", "C", "D", "E", "U"]);
    close(eng.combined.gradeDistribution[0]!.percent, 25);
    expect(eng.combined.ab).toEqual({ count: 1, percent: 25 });
    expect(eng.combined.abc).toEqual({ count: 3, percent: 75 });
    expect(eng.combined.deu).toEqual({ count: 1, percent: 25 });
  });
  it("uses each subject's own maximum", () => {
    // Maths /50 in 6A: 45, 25, blank, blank, 30 -> 100 / 150
    expect(maths.combined).toMatchObject({ assessed: 3, pending: 2, totalObtained: 100, totalPossible: 150 });
    close(maths.combined.averagePercentage, (100 / 150) * 100);
  });
  it("gender analysis uses assessed students per gender as its denominator, never blank marks", () => {
    // English: girls s1 90, s3 60 ; boys s2 0, s4 blank, s5 60
    expect(eng.girls).toMatchObject({ expected: 2, assessed: 2, pending: 0 });
    close(eng.girls.averagePercentage, 75);
    expect(eng.girls.ab).toEqual({ count: 1, percent: 50 });
    expect(eng.boys).toMatchObject({ expected: 3, assessed: 2, enteredZero: 1, pending: 1 });
    close(eng.boys.averagePercentage, 30);
    expect(eng.boys.deu).toEqual({ count: 1, percent: 50 }); // 1 of 2 ASSESSED boys, not 1 of 3
    expect(eng.boys.abc.percent).toBe(50);
    expect(eng.otherCount).toBe(0);
  });
  it("keeps students with another or unspecified gender in combined only", () => {
    const s7 = analyseScope(students.filter((s) => s.classId === "7A"), config, marks).subjects.find((s) => s.subjectId === "eng")!.stats;
    expect(s7.otherCount).toBe(1);
    expect(s7.combined.assessed).toBe(2);
    expect(s7.boys.assessed + s7.girls.assessed).toBe(1);
  });
  it("makes the AB/ABC/DEU definitions configurable", () => {
    const strict = analyseScope(students.filter((s) => s.classId === "6A"), config, marks, { ab: ["A"], abc: ["A", "B"], deu: ["E", "U"] });
    const stats = strict.subjects.find((s) => s.subjectId === "eng")!.stats.combined;
    expect(stats.ab.count).toBe(1);
    expect(stats.abc.count).toBe(1);
    expect(stats.deu.count).toBe(1);
    expect(DEFAULT_GRADE_GROUPS.abc).toEqual(["A", "B", "C"]);
  });
  it("flags subjects whose maximum differs between standards and still computes percentages fairly", () => {
    const all = analyseScope(students, config, marks).subjects.find((s) => s.subjectId === "maths")!;
    expect(all.mixedMaximums).toBe(true);
    expect(all.maximumMarks).toEqual([50, 100]);
    // 6A+6B Maths /50: 45, 25, 30, 30; 7A Maths /100: 75, 100.
    expect(all.stats.combined).toMatchObject({ assessed: 6, pending: 2, totalObtained: 305, totalPossible: 4 * 50 + 2 * 100 });
    close(all.stats.combined.averagePercentage, (305 / 400) * 100);
    close(all.stats.combined.meanStudentPercentage, (90 + 50 + 60 + 60 + 75 + 100) / 6);
    expect(all.stats.combined.highest).toMatchObject({ marks: 100, maximumMarks: 100, percentage: 100 });
  });
});

describe("overall analysis and missing marks", () => {
  const scope = analyseScope(students.filter((s) => s.standardId === "s6"), config, marks);
  it("reports entered, entered-zero and pending marks across all expected marks", () => {
    // 6 students x 4 subjects = 24 expected; entered 90,45,18,9 | 0,25,10,5 | 60,20 | - | 60,30,10,5 | 60,30,10,5
    expect(scope.markCounts).toEqual({ expected: 24, entered: 18, enteredZero: 1, pending: 6 });
  });
  it("includes only students with a COMPLETE overall in the averages and tracks who is incomplete", () => {
    const incl = scope.overall.includingCapa.combined;
    expect(incl).toMatchObject({ expected: 6, assessed: 4, pending: 2, totalObtained: 153 + 35 + 100 + 100, totalPossible: 4 * 170 });
    close(incl.averagePercentage, ((153 + 35 + 100 + 100) / 680) * 100);
    expect(scope.overall.completionIncludingCapa).toEqual({ students: 6, complete: 4, incomplete: 1, notStarted: 1 });
    expect(scope.overall.completionExcludingCapa).toMatchObject({ complete: 4, incomplete: 1, notStarted: 1 });
  });
  it("splits overall results by gender with assessed denominators, for both CAPA variants", () => {
    const incl = scope.overall.includingCapa;
    expect(incl.girls).toMatchObject({ expected: 3, assessed: 2, pending: 1 }); // s3 incomplete
    expect(incl.boys).toMatchObject({ expected: 3, assessed: 2, pending: 1 });  // s4 not started
    const excl = scope.overall.excludingCapa;
    expect(excl.combined.totalPossible).toBe(4 * 150);
    expect(excl.combined.totalObtained).toBe(135 + 25 + 90 + 90);
  });
  it("grades overall results using the examination's boundaries", () => {
    const dist = Object.fromEntries(scope.overall.includingCapa.combined.gradeDistribution.map((g) => [g.grade, g.count]));
    // 90% A, 20.6% U, 58.8% C, 58.8% C
    expect(dist).toEqual({ A: 1, B: 0, C: 2, D: 0, E: 0, U: 1 });
  });
  it("a record with no results at all stays pending, never zero", () => {
    const empty = analyseScope([student("z", "male", "6A", "s6")], config, new Map());
    expect(empty.overall.includingCapa.combined).toMatchObject({ assessed: 0, pending: 1, averagePercentage: null, totalObtained: 0 });
    expect(empty.subjects[0]!.stats.combined.averagePercentage).toBeNull();
    expect(empty.subjects[0]!.stats.combined.ab.percent).toBeNull();
  });
});

describe("aggregation consistency across class, standard, department and school", () => {
  const byClass = (id: string) => analyseScope(students.filter((s) => s.classId === id), config, marks);
  const school = analyseScope(students, config, marks);
  const classes = ["6A", "6B", "7A"].map(byClass);

  it("school totals are exactly the sum of the classes, for every subject", () => {
    for (const subject of school.subjects) {
      const parts = classes.flatMap((c) => c.subjects.filter((s) => s.subjectId === subject.subjectId));
      const sum = (pick: (s: (typeof parts)[number]) => number) => parts.reduce((t, s) => t + pick(s), 0);
      const c = subject.stats.combined;
      expect(c.expected).toBe(sum((s) => s.stats.combined.expected));
      expect(c.assessed).toBe(sum((s) => s.stats.combined.assessed));
      expect(c.pending).toBe(sum((s) => s.stats.combined.pending));
      expect(c.enteredZero).toBe(sum((s) => s.stats.combined.enteredZero));
      expect(c.totalObtained).toBeCloseTo(sum((s) => s.stats.combined.totalObtained), 9);
      expect(c.totalPossible).toBeCloseTo(sum((s) => s.stats.combined.totalPossible), 9);
      expect(c.ab.count).toBe(sum((s) => s.stats.combined.ab.count));
      expect(c.deu.count).toBe(sum((s) => s.stats.combined.deu.count));
      for (const grade of c.gradeDistribution) {
        expect(grade.count).toBe(parts.reduce((t, p) => t + p.stats.combined.gradeDistribution.find((g) => g.grade === grade.grade)!.count, 0));
      }
    }
  });
  it("combined gender figures partition the combined figures", () => {
    for (const subject of school.subjects) {
      const s = subject.stats;
      expect(s.boys.assessed + s.girls.assessed).toBeLessThanOrEqual(s.combined.assessed);
      expect(s.boys.expected + s.girls.expected + s.otherCount).toBe(s.combined.expected);
      expect(s.boys.totalObtained + s.girls.totalObtained).toBeLessThanOrEqual(s.combined.totalObtained + 1e-9);
    }
  });
  it("overall figures add up the same way, and a standard is the union of its classes", () => {
    const standard6 = analyseScope(students.filter((s) => s.standardId === "s6"), config, marks);
    const a = byClass("6A").overall.includingCapa.combined, b = byClass("6B").overall.includingCapa.combined;
    const s = standard6.overall.includingCapa.combined;
    expect(s.assessed).toBe(a.assessed + b.assessed);
    expect(s.totalObtained).toBe(a.totalObtained + b.totalObtained);
    expect(s.totalPossible).toBe(a.totalPossible + b.totalPossible);
    close(s.averagePercentage, (s.totalObtained / s.totalPossible) * 100);
    // Department of both standards == whole school here.
    const department = analyseScope(students.filter((x) => x.departmentId === "dept"), config, marks);
    expect(department).toEqual(school);
    // Class breakdown inside the school reproduces the class analyses.
    for (const c of school.classes) {
      const own = byClass(c.classId).overall;
      expect(c.overallIncludingCapa).toEqual(own.includingCapa.combined);
      expect(c.overallExcludingCapa).toEqual(own.excludingCapa.combined);
    }
  });
  it("a standard analysis is not just its first class", () => {
    const standard6 = analyseScope(students.filter((s) => s.standardId === "s6"), config, marks);
    expect(standard6.studentCount).toBe(6);
    expect(standard6.studentCount).toBeGreaterThan(byClass("6A").studentCount);
  });
});

describe("rankings", () => {
  it("uses competition ranking: ties share a rank and the next rank skips", () => {
    const ranks = competitionRanks([
      { id: "a", value: 90 }, { id: "b", value: 80 }, { id: "c", value: 80 }, { id: "d", value: 70 }, { id: "e", value: null },
    ]);
    expect([...ranks.values()]).toEqual([1, 2, 2, 4, null]);
    expect(competitionRanks([{ id: "a", value: 5 }, { id: "b", value: 5 }, { id: "c", value: 5 }, { id: "d", value: 1 }]).get("d")).toBe(4);
  });
  it("treats mathematically equal percentages as ties even when marks and maximums differ", () => {
    const equal = competitionRanks([{ id: "a", value: (7 * 100) / 10 }, { id: "b", value: (70 * 100) / 100 }, { id: "c", value: (1 * 100) / 3 }, { id: "d", value: (2 * 100) / 6 }]);
    expect(equal.get("a")).toBe(equal.get("b"));
    expect(equal.get("c")).toBe(equal.get("d"));
  });
  const rows = rankOverall(records.filter((r) => r.student.standardId === "s6"));
  it("ranks only complete results; incomplete students are unranked with a provisional percentage", () => {
    const byId = Object.fromEntries(rows.map((r) => [r.student.studentId, r]));
    expect(byId.s1!.rank).toBe(1);
    expect(byId.s5!.rank).toBe(2);
    expect(byId.s6!.rank).toBe(2); // tie with s5
    expect(byId.s2!.rank).toBe(4); // next rank reflects 3 students ahead
    expect(byId.s3!.rank).toBeNull();
    expect(byId.s3!.including.provisionalPercentage).not.toBeNull();
    expect(byId.s3!.including.percentage).toBeNull();
    expect(byId.s4!.rank).toBeNull();
    expect(rows.slice(-2).every((r) => r.rank === null)).toBe(true); // unranked listed last
  });
  it("gives both the class ranking and the scope ranking", () => {
    const byId = Object.fromEntries(rows.map((r) => [r.student.studentId, r]));
    // Class 6A: s1 1st, s5 2nd, s2 3rd. Scope (6A+6B): s6 ties s5.
    expect(byId.s1!.classRank).toBe(1);
    expect(byId.s5!.classRank).toBe(2);
    expect(byId.s2!.classRank).toBe(3);
    expect(byId.s6!.classRank).toBe(1); // alone in 6B
    expect(byId.s5!.rank).toBe(byId.s6!.rank);
  });
  it("ranks the excluding-CAPA overall separately", () => {
    const byId = Object.fromEntries(rows.map((r) => [r.student.studentId, r]));
    expect(byId.s1!.rankExcludingCapa).toBe(1);
    expect(byId.s5!.rankExcludingCapa).toBe(2);
    expect(byId.s2!.rankExcludingCapa).toBe(4);
  });
  it("ranks subjects by percentage so different maximums compare fairly, leaving blanks unranked", () => {
    const maths = rankSubject(records, "maths");
    const get = (id: string) => maths.find((r) => r.student.studentId === id)!;
    // s8 100/100 = 100%, s1 45/50 = 90%, s7 75/100 = 75%, s5 and s6 30/50 = 60%, s2 25/50 = 50%
    expect(get("s8").rank).toBe(1);
    expect(get("s1").rank).toBe(2);
    expect(get("s7").rank).toBe(3);
    expect(get("s5").rank).toBe(4);
    expect(get("s6").rank).toBe(4);
    expect(get("s2").rank).toBe(6);
    expect(get("s3").rank).toBeNull();
    expect(get("s4").rank).toBeNull();
    expect(get("s8").maximumMarks).toBe(100);
    expect(get("s1").maximumMarks).toBe(50);
  });
  it("a genuine zero is ranked (last), a blank is not", () => {
    const eng = rankSubject(records.filter((r) => r.student.classId === "6A"), "eng");
    expect(eng.find((r) => r.student.studentId === "s2")).toMatchObject({ rank: 4, marks: 0 });
    expect(eng.find((r) => r.student.studentId === "s4")).toMatchObject({ rank: null, marks: null });
  });
});

describe("alerts", () => {
  const classTargets = ["6A", "6B", "7A"].map((id) => ({ level: "class" as const, id, label: `Class ${id}`, analysis: analyseScope(students.filter((s) => s.classId === id), config, marks) }));
  const rule = (over: Partial<Parameters<typeof evaluateAlerts>[0][number]>) => ({
    id: "r", name: "Low", metric: "subject_average" as const, direction: "below" as const, threshold: 55, level: "class" as const,
    subjectId: null, minimumAssessed: 1, severity: "warning" as const, ...over,
  });
  it("raises alerts only where the configured condition is met, using configured thresholds", () => {
    const alerts = evaluateAlerts([rule({ subjectId: "eng" })], classTargets);
    expect(alerts.map((a) => [a.targetLabel, a.subjectName])).toEqual([["Class 6A", "ENG"]]); // 6A English 52.5% < 55
    expect(alerts[0]).toMatchObject({ value: 52.5, threshold: 55, assessed: 4 });
    expect(evaluateAlerts([rule({ subjectId: "eng", threshold: 50 })], classTargets)).toEqual([]);
    expect(evaluateAlerts([], classTargets)).toEqual([]); // no rules, no alerts
  });
  it("respects minimum assessed, direction, metric and level", () => {
    expect(evaluateAlerts([rule({ subjectId: "eng", minimumAssessed: 5 })], classTargets)).toEqual([]);
    const above = evaluateAlerts([rule({ metric: "subject_deu_percent", direction: "above", threshold: 20, subjectId: "eng" })], classTargets);
    expect(above.some((a) => a.targetLabel === "Class 6A" && a.value === 25)).toBe(true);
    const overall = evaluateAlerts([rule({ metric: "overall_average", threshold: 70 })], classTargets);
    expect(overall.every((a) => a.subjectId === null)).toBe(true);
    expect(evaluateAlerts([rule({ level: "school" })], classTargets)).toEqual([]); // no school target supplied
  });
  it("lists critical alerts first", () => {
    const alerts = evaluateAlerts([rule({ id: "w", subjectId: "eng" }), rule({ id: "c", subjectId: "eng", severity: "critical" })], classTargets);
    expect(alerts[0]!.severity).toBe("critical");
  });
});

describe("examination comparison", () => {
  const sideFor = (cfg: AnalysisConfig, m: Map<string, number | null>, list = students) => ({ analysis: analyseScope(list, cfg, m), config: cfg });
  const base = sideFor(config, marks);

  it("compares equivalent subjects and reports changes", () => {
    const improved = new Map(marks);
    improved.set(marksKey("e-s2", "eng"), 50);
    const result = compareAnalyses(base, sideFor(config, improved));
    const eng = result.subjects.find((s) => s.subjectId === "eng")!;
    expect(eng.average.change).toBeGreaterThan(0);
    expect(eng.maximumsDiffer).toBe(false);
    expect(result.overallComparable).toBe(true);
    expect(result.overall.includingCapa.change).toBeGreaterThan(0);
    expect(result.participation).toMatchObject({ baseStudents: 8, otherStudents: 8 });
  });
  it("flags different maximum marks, CAPA settings, grade scales and participants, and never pairs unmatched subjects", () => {
    const changed: AnalysisConfig = {
      gradeBoundaries: boundaries.map((b) => (b.grade === "A" ? { ...b, minimumPercent: 75 } : b)),
      subjects: [
        ...config.subjects.filter((s) => s.subjectId !== "pe" && s.subjectId !== "maths"),
        sub("maths", "s6", 100), sub("maths", "s7", 100),
        sub("art", "s6", 20, { isCapa: false }),
        sub("music", "s6", 50),
      ].filter((s, i, all) => all.findIndex((x) => x.subjectId === s.subjectId && x.standardId === s.standardId) === i),
    };
    const fewer = students.slice(0, 6);
    const result = compareAnalyses(base, sideFor(changed, marks, fewer));
    const maths = result.subjects.find((s) => s.subjectId === "maths")!;
    expect(maths.maximumsDiffer).toBe(true);
    expect(result.gradeScalesMatch).toBe(false);
    expect(result.overallComparable).toBe(false);
    expect(result.onlyInBase).toContain("PE");
    expect(result.onlyInOther).toContain("MUSIC");
    expect(result.subjects.find((s) => s.subjectId === "music")).toBeUndefined();
    expect(result.subjects.find((s) => s.subjectId === "pe")).toBeUndefined();
    const text = result.warnings.join(" | ");
    expect(text).toMatch(/maximum marks differ/);
    expect(text).toMatch(/grade boundaries/);
    expect(text).toMatch(/participating students differs \(8 vs 6\)/);
    expect(result.participation).toMatchObject({ baseStudents: 8, otherStudents: 6 });
  });
  it("compares gender performance and class performance", () => {
    const result = compareAnalyses(base, base);
    expect(result.overall.boysIncludingCapa.change).toBe(0);
    expect(result.overall.girlsIncludingCapa.change).toBe(0);
    expect(result.classes.map((c) => c.classId).sort()).toEqual(["6A", "6B", "7A"]);
    expect(result.gradeDistribution.map((g) => g.grade)).toEqual(["A", "B", "C", "D", "E", "U"]);
  });
});

describe("summarizeEntries", () => {
  it("never lets pending entries into any denominator", () => {
    const stats = summarizeEntries(
      [{ marks: 50, maximumMarks: 100, grade: "C" }, { marks: null, maximumMarks: 100, grade: null }, { marks: 0, maximumMarks: 100, grade: "U" }],
      boundaries,
    );
    expect(stats).toMatchObject({ expected: 3, assessed: 2, pending: 1, enteredZero: 1, totalPossible: 200 });
    expect(stats.deu.percent).toBe(50);
    expect(stats.abc.percent).toBe(50);
  });
});
