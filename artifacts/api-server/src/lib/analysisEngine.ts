/**
 * Academic analysis engine (pure; no database, no clock).
 *
 * Every analytical view (class, standard, department, school, comparison,
 * alerts, rankings) is produced by these functions. A "scope" is nothing more
 * than the set of students passed in, so a standard analysis is computed by the
 * same code that computes one class and cannot drift from it.
 *
 * Rules, in one place:
 *  - A BLANK (null) mark is pending. It is never zero, it adds nothing to the
 *    marks obtained or the maximum possible, and it is never in a denominator.
 *  - A ZERO is a genuine mark: it is assessed, graded and averaged.
 *  - Percentages are marks / each subject's configured maximum (from the
 *    examination's configuration snapshot) x 100.
 *  - Overall = total obtained / total possible x 100. Excluding CAPA removes
 *    CAPA subjects from BOTH sums. Overall results exist only when every
 *    counted subject has been entered; until then they are provisional.
 *  - Grades come from the examination's snapshot grade boundaries, never from
 *    the school's current ones.
 *  - AB / ABC / DEU percentages use ASSESSED students as the denominator.
 */
import {
  calculateOverall,
  calculateOverallExcludingCapa,
  gradeForMarks,
  gradeForPercentage,
  percentageOf,
  type GradeBoundary,
  type OverallResult,
  type SubjectScore,
} from "./calculationEngine";
import { fromCents, toCents } from "./marksValidation";

// ───────────────────────── Types ─────────────────────────

export type GradeGroups = { ab: readonly string[]; abc: readonly string[]; deu: readonly string[] };

/** The initial reporting definitions. Schools may override them (see school analysis settings). */
export const DEFAULT_GRADE_GROUPS: GradeGroups = {
  ab: ["A", "B"],
  abc: ["A", "B", "C"],
  deu: ["D", "E", "U"],
};

export type Gender = "male" | "female" | "other" | "not_specified";

export type AnalysisStudent = {
  studentId: string;
  enrollmentId: string;
  studentNumber: string;
  fullName: string;
  gender: Gender;
  classId: string;
  standardId: string;
  departmentId: string | null;
};

export type SnapshotSubject = {
  subjectId: string;
  subjectName: string;
  standardId: string;
  maximumMarks: number;
  isCapa: boolean;
  includeInOverall: boolean;
};

export type AnalysisConfig = {
  subjects: readonly SnapshotSubject[];
  gradeBoundaries: readonly GradeBoundary[];
};

/** marks keyed by `${enrollmentId}:${subjectId}`. Absent and null both mean pending. */
export type MarksLookup = ReadonlyMap<string, number | null>;
export const marksKey = (enrollmentId: string, subjectId: string) => `${enrollmentId}:${subjectId}`;

export type StudentSubjectRecord = {
  subject: SnapshotSubject;
  marks: number | null;
  percentage: number | null;
  grade: string | null;
};

export type StudentOverall = OverallResult & {
  /** Percentage over what has been entered so far; only for display as provisional. */
  provisionalPercentage: number | null;
  /** Present only when the result is complete. */
  grade: string | null;
};

export type StudentRecord = {
  student: AnalysisStudent;
  subjects: StudentSubjectRecord[];
  including: StudentOverall;
  excluding: StudentOverall;
};

export type Extreme = { marks: number; maximumMarks: number; percentage: number };
export type BandStat = { count: number; percent: number | null };
export type GradeCount = { grade: string; count: number; percent: number | null };

export type GroupStats = {
  /** Students (or student-subject pairs) that should have a result. */
  expected: number;
  /** Entered marks, including genuine zeros. The denominator for every percentage below. */
  assessed: number;
  enteredZero: number;
  /** Blank marks: neither assessed nor counted as zero. */
  pending: number;
  totalObtained: number;
  totalPossible: number;
  /** totalObtained / totalPossible x 100, weighted by each entry's maximum. */
  averagePercentage: number | null;
  /** Plain mean of the individual percentages. Equals the above when maxima are equal. */
  meanStudentPercentage: number | null;
  highest: Extreme | null;
  lowest: Extreme | null;
  gradeDistribution: GradeCount[];
  ab: BandStat;
  abc: BandStat;
  deu: BandStat;
};

export type GenderBreakdown = {
  combined: GroupStats;
  boys: GroupStats;
  girls: GroupStats;
  /** Students whose gender is "other" or not specified; included in combined only. */
  otherCount: number;
};

export type SubjectAnalysis = {
  subjectId: string;
  subjectName: string;
  isCapa: boolean;
  includeInOverall: boolean;
  /** Distinct configured maximums across the students analysed. */
  maximumMarks: number[];
  mixedMaximums: boolean;
  stats: GenderBreakdown;
};

export type Completion = { students: number; complete: number; incomplete: number; notStarted: number };

export type OverallAnalysis = {
  includingCapa: GenderBreakdown;
  excludingCapa: GenderBreakdown;
  completionIncludingCapa: Completion;
  completionExcludingCapa: Completion;
};

export type MarkCounts = { expected: number; entered: number; enteredZero: number; pending: number };

export type ClassPerformance = {
  classId: string;
  students: number;
  overallIncludingCapa: GroupStats;
  overallExcludingCapa: GroupStats;
  completionIncludingCapa: Completion;
};

export type ScopeAnalysis = {
  studentCount: number;
  markCounts: MarkCounts;
  subjects: SubjectAnalysis[];
  overall: OverallAnalysis;
  classes: ClassPerformance[];
};

// ───────────────────────── Student records ─────────────────────────

const emptyOverall = (): StudentOverall => ({
  totalObtained: 0, totalPossible: 0, percentage: null, subjectsCounted: 0, pendingSubjects: 0,
  complete: false, provisionalPercentage: null, grade: null,
});

function withGrade(
  result: OverallResult,
  provisional: OverallResult,
  boundaries: readonly GradeBoundary[],
): StudentOverall {
  return {
    ...result,
    provisionalPercentage: provisional.percentage,
    grade: result.complete ? gradeForPercentage(result.percentage, boundaries) : null,
  };
}

/** One record per student, using the subjects configured for that student's standard in the examination. */
export function buildStudentRecords(
  students: readonly AnalysisStudent[],
  config: AnalysisConfig,
  marks: MarksLookup,
): StudentRecord[] {
  const subjectsByStandard = new Map<string, SnapshotSubject[]>();
  for (const subject of config.subjects) {
    const list = subjectsByStandard.get(subject.standardId) ?? [];
    list.push(subject);
    subjectsByStandard.set(subject.standardId, list);
  }
  return students.map((student) => {
    const applicable = subjectsByStandard.get(student.standardId) ?? [];
    const subjects: StudentSubjectRecord[] = applicable.map((subject) => {
      const value = marks.get(marksKey(student.enrollmentId, subject.subjectId)) ?? null;
      return {
        subject,
        marks: value,
        percentage: value === null ? null : percentageOf(value, subject.maximumMarks),
        grade: gradeForMarks(value, subject.maximumMarks, config.gradeBoundaries),
      };
    });
    const scores: SubjectScore[] = subjects.map((record) => ({
      subjectId: record.subject.subjectId,
      marks: record.marks,
      maximumMarks: record.subject.maximumMarks,
      isCapa: record.subject.isCapa,
      includeInOverall: record.subject.includeInOverall,
    }));
    const including = scores.length ? withGrade(calculateOverall(scores), calculateOverall(scores, { requireComplete: false }), config.gradeBoundaries) : emptyOverall();
    const excluding = scores.length ? withGrade(calculateOverallExcludingCapa(scores), calculateOverallExcludingCapa(scores, { requireComplete: false }), config.gradeBoundaries) : emptyOverall();
    return { student, subjects, including, excluding };
  });
}

// ───────────────────────── Summaries ─────────────────────────

/** One thing to summarise: a subject mark, or a student's complete overall result. marks null = pending. */
export type SummaryEntry = { marks: number | null; maximumMarks: number; grade: string | null };

const pct = (part: number, whole: number): number | null => (whole > 0 ? (part * 100) / whole : null);

/** The single summariser behind every subject, overall, class, standard, department and school figure. */
export function summarizeEntries(
  entries: readonly SummaryEntry[],
  boundaries: readonly GradeBoundary[],
  groups: GradeGroups = DEFAULT_GRADE_GROUPS,
): GroupStats {
  const assessedEntries = entries.filter((entry): entry is SummaryEntry & { marks: number } => entry.marks !== null);
  const assessed = assessedEntries.length;
  let obtainedCents = 0;
  let possibleCents = 0;
  let percentageSum = 0;
  let highest: Extreme | null = null;
  let lowest: Extreme | null = null;
  const gradeCounts = new Map<string, number>();
  for (const entry of assessedEntries) {
    obtainedCents += toCents(entry.marks);
    possibleCents += toCents(entry.maximumMarks);
    const percentage = percentageOf(entry.marks, entry.maximumMarks);
    if (percentage !== null) {
      percentageSum += percentage;
      const extreme: Extreme = { marks: entry.marks, maximumMarks: entry.maximumMarks, percentage };
      if (!highest || percentage > highest.percentage) highest = extreme;
      if (!lowest || percentage < lowest.percentage) lowest = extreme;
    }
    if (entry.grade) gradeCounts.set(entry.grade, (gradeCounts.get(entry.grade) ?? 0) + 1);
  }
  const ordered = [...boundaries].sort((a, b) => b.minimumPercent - a.minimumPercent);
  const countIn = (members: readonly string[]) =>
    members.reduce((sum, grade) => sum + (gradeCounts.get(grade) ?? 0), 0);
  const band = (members: readonly string[]): BandStat => {
    const count = countIn(members);
    return { count, percent: pct(count, assessed) };
  };
  return {
    expected: entries.length,
    assessed,
    enteredZero: assessedEntries.filter((entry) => entry.marks === 0).length,
    pending: entries.length - assessed,
    totalObtained: fromCents(obtainedCents),
    totalPossible: fromCents(possibleCents),
    averagePercentage: possibleCents > 0 ? (obtainedCents * 100) / possibleCents : null,
    meanStudentPercentage: assessed > 0 ? percentageSum / assessed : null,
    highest,
    lowest,
    gradeDistribution: ordered.map((boundary) => {
      const count = gradeCounts.get(boundary.grade) ?? 0;
      return { grade: boundary.grade, count, percent: pct(count, assessed) };
    }),
    ab: band(groups.ab),
    abc: band(groups.abc),
    deu: band(groups.deu),
  };
}

function genderBreakdown<T extends { gender: Gender }>(
  items: readonly T[],
  toEntry: (item: T) => SummaryEntry,
  boundaries: readonly GradeBoundary[],
  groups: GradeGroups,
): GenderBreakdown {
  const summarize = (subset: readonly T[]) => summarizeEntries(subset.map(toEntry), boundaries, groups);
  return {
    combined: summarize(items),
    boys: summarize(items.filter((item) => item.gender === "male")),
    girls: summarize(items.filter((item) => item.gender === "female")),
    otherCount: items.filter((item) => item.gender !== "male" && item.gender !== "female").length,
  };
}

export function analyseSubjects(
  records: readonly StudentRecord[],
  config: AnalysisConfig,
  groups: GradeGroups = DEFAULT_GRADE_GROUPS,
): SubjectAnalysis[] {
  const bySubject = new Map<string, Array<{ gender: Gender; record: StudentSubjectRecord }>>();
  for (const student of records) {
    for (const record of student.subjects) {
      const list = bySubject.get(record.subject.subjectId) ?? [];
      list.push({ gender: student.student.gender, record });
      bySubject.set(record.subject.subjectId, list);
    }
  }
  return [...bySubject.values()]
    .map((items) => {
      const first = items[0]!.record.subject;
      const maxima = [...new Set(items.map((item) => item.record.subject.maximumMarks))].sort((a, b) => a - b);
      return {
        subjectId: first.subjectId,
        subjectName: first.subjectName,
        isCapa: first.isCapa,
        includeInOverall: first.includeInOverall,
        maximumMarks: maxima,
        mixedMaximums: maxima.length > 1,
        stats: genderBreakdown(
          items,
          (item) => ({ marks: item.record.marks, maximumMarks: item.record.subject.maximumMarks, grade: item.record.grade }),
          config.gradeBoundaries,
          groups,
        ),
      };
    })
    .sort((a, b) => a.subjectName.localeCompare(b.subjectName));
}

const completionOf = (overalls: readonly StudentOverall[]): Completion => ({
  students: overalls.length,
  complete: overalls.filter((o) => o.complete).length,
  incomplete: overalls.filter((o) => !o.complete && o.subjectsCounted > 0).length,
  notStarted: overalls.filter((o) => !o.complete && o.subjectsCounted === 0).length,
});

/** An overall result is an "entry" only when complete; otherwise it is pending. */
const overallEntry = (overall: StudentOverall): SummaryEntry =>
  overall.complete
    ? { marks: overall.totalObtained, maximumMarks: overall.totalPossible, grade: overall.grade }
    : { marks: null, maximumMarks: overall.totalPossible, grade: null };

export function analyseOverall(
  records: readonly StudentRecord[],
  config: AnalysisConfig,
  groups: GradeGroups = DEFAULT_GRADE_GROUPS,
): OverallAnalysis {
  const rows = records.map((record) => ({ gender: record.student.gender, record }));
  return {
    includingCapa: genderBreakdown(rows, (row) => overallEntry(row.record.including), config.gradeBoundaries, groups),
    excludingCapa: genderBreakdown(rows, (row) => overallEntry(row.record.excluding), config.gradeBoundaries, groups),
    completionIncludingCapa: completionOf(records.map((r) => r.including)),
    completionExcludingCapa: completionOf(records.map((r) => r.excluding)),
  };
}

/** Entered marks, entered zeros and pending marks across every expected student-subject pair. */
export function countMarks(records: readonly StudentRecord[]): MarkCounts {
  let expected = 0, entered = 0, enteredZero = 0;
  for (const student of records) {
    for (const record of student.subjects) {
      expected += 1;
      if (record.marks !== null) {
        entered += 1;
        if (record.marks === 0) enteredZero += 1;
      }
    }
  }
  return { expected, entered, enteredZero, pending: expected - entered };
}

export function analyseClasses(
  records: readonly StudentRecord[],
  config: AnalysisConfig,
  groups: GradeGroups = DEFAULT_GRADE_GROUPS,
): ClassPerformance[] {
  const byClass = new Map<string, StudentRecord[]>();
  for (const record of records) {
    const list = byClass.get(record.student.classId) ?? [];
    list.push(record);
    byClass.set(record.student.classId, list);
  }
  return [...byClass.entries()].map(([classId, list]) => ({
    classId,
    students: list.length,
    overallIncludingCapa: summarizeEntries(list.map((r) => overallEntry(r.including)), config.gradeBoundaries, groups),
    overallExcludingCapa: summarizeEntries(list.map((r) => overallEntry(r.excluding)), config.gradeBoundaries, groups),
    completionIncludingCapa: completionOf(list.map((r) => r.including)),
  }));
}

/** The one entry point used by reports, comparisons and alerts. */
export function analyseScope(
  students: readonly AnalysisStudent[],
  config: AnalysisConfig,
  marks: MarksLookup,
  groups: GradeGroups = DEFAULT_GRADE_GROUPS,
): ScopeAnalysis {
  const records = buildStudentRecords(students, config, marks);
  return {
    studentCount: students.length,
    markCounts: countMarks(records),
    subjects: analyseSubjects(records, config, groups),
    overall: analyseOverall(records, config, groups),
    classes: analyseClasses(records, config, groups),
  };
}

// ───────────────────────── Rankings ─────────────────────────

/**
 * Competition ranking ("1224"): equal values share a rank, and the next rank
 * is one more than the number of items ahead. Null values are not ranked.
 */
export function competitionRanks(items: ReadonlyArray<{ id: string; value: number | null }>): Map<string, number | null> {
  const ranked = items.filter((item): item is { id: string; value: number } => item.value !== null)
    .sort((a, b) => b.value - a.value);
  const result = new Map<string, number | null>(items.map((item) => [item.id, null]));
  let rank = 0;
  ranked.forEach((item, index) => {
    if (index === 0 || item.value !== ranked[index - 1]!.value) rank = index + 1;
    result.set(item.id, rank);
  });
  return result;
}

export type OverallRankingRow = {
  student: AnalysisStudent;
  /** Rank within the analysed scope; null while the overall result is incomplete. */
  rank: number | null;
  rankExcludingCapa: number | null;
  /** Rank within the student's own class (always the class ranking). */
  classRank: number | null;
  including: StudentOverall;
  excluding: StudentOverall;
};

/**
 * Ranks students by overall percentage. Only COMPLETE results are ranked;
 * incomplete ones are returned unranked with a provisional percentage so they
 * are never presented as final. Because a scope is just a set of students, the
 * same function gives the class ranking, and (optionally) standard, department
 * and school rankings.
 */
export function rankOverall(records: readonly StudentRecord[]): OverallRankingRow[] {
  const id = (record: StudentRecord) => record.student.enrollmentId;
  const scopeIncl = competitionRanks(records.map((r) => ({ id: id(r), value: r.including.complete ? r.including.percentage : null })));
  const scopeExcl = competitionRanks(records.map((r) => ({ id: id(r), value: r.excluding.complete ? r.excluding.percentage : null })));
  const classRank = new Map<string, number | null>();
  const byClass = new Map<string, StudentRecord[]>();
  for (const record of records) {
    const list = byClass.get(record.student.classId) ?? [];
    list.push(record);
    byClass.set(record.student.classId, list);
  }
  for (const list of byClass.values()) {
    for (const [key, value] of competitionRanks(list.map((r) => ({ id: id(r), value: r.including.complete ? r.including.percentage : null })))) {
      classRank.set(key, value);
    }
  }
  return records
    .map((record) => ({
      student: record.student,
      rank: scopeIncl.get(id(record)) ?? null,
      rankExcludingCapa: scopeExcl.get(id(record)) ?? null,
      classRank: classRank.get(id(record)) ?? null,
      including: record.including,
      excluding: record.excluding,
    }))
    .sort(compareRanked);
}

function compareRanked(a: OverallRankingRow, b: OverallRankingRow): number {
  if (a.rank !== null && b.rank !== null) return a.rank - b.rank || a.student.fullName.localeCompare(b.student.fullName);
  if (a.rank !== null) return -1;
  if (b.rank !== null) return 1;
  return (b.including.provisionalPercentage ?? -1) - (a.including.provisionalPercentage ?? -1) || a.student.fullName.localeCompare(b.student.fullName);
}

export type SubjectRankingRow = {
  student: AnalysisStudent;
  /** Percentage-based, so subjects with different maximums are comparable. Null while the mark is blank. */
  rank: number | null;
  classRank: number | null;
  marks: number | null;
  maximumMarks: number;
  percentage: number | null;
  grade: string | null;
};

export function rankSubject(records: readonly StudentRecord[], subjectId: string): SubjectRankingRow[] {
  const rows = records.flatMap((record) => {
    const entry = record.subjects.find((item) => item.subject.subjectId === subjectId);
    return entry ? [{ record, entry }] : [];
  });
  const id = (row: (typeof rows)[number]) => row.record.student.enrollmentId;
  const scopeRanks = competitionRanks(rows.map((row) => ({ id: id(row), value: row.entry.percentage })));
  const classRanks = new Map<string, number | null>();
  const byClass = new Map<string, typeof rows>();
  for (const row of rows) {
    const list = byClass.get(row.record.student.classId) ?? [];
    list.push(row);
    byClass.set(row.record.student.classId, list);
  }
  for (const list of byClass.values()) {
    for (const [key, value] of competitionRanks(list.map((row) => ({ id: id(row), value: row.entry.percentage })))) classRanks.set(key, value);
  }
  return rows
    .map((row) => ({
      student: row.record.student,
      rank: scopeRanks.get(id(row)) ?? null,
      classRank: classRanks.get(id(row)) ?? null,
      marks: row.entry.marks,
      maximumMarks: row.entry.subject.maximumMarks,
      percentage: row.entry.percentage,
      grade: row.entry.grade,
    }))
    .sort((a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity) || a.student.fullName.localeCompare(b.student.fullName));
}

// ───────────────────────── Alerts ─────────────────────────

export type AlertMetric =
  | "subject_average" | "subject_ab_percent" | "subject_abc_percent" | "subject_deu_percent"
  | "overall_average" | "overall_average_excluding_capa";
export type AlertLevel = "class" | "standard" | "department" | "school";

export type AlertRuleInput = {
  id: string;
  name: string;
  metric: AlertMetric;
  direction: "below" | "above";
  threshold: number;
  level: AlertLevel;
  subjectId: string | null;
  minimumAssessed: number;
  severity: "warning" | "critical";
};

export type AlertTarget = { level: AlertLevel; id: string | null; label: string; analysis: ScopeAnalysis };

export type PerformanceAlert = {
  ruleId: string;
  ruleName: string;
  severity: "warning" | "critical";
  metric: AlertMetric;
  direction: "below" | "above";
  threshold: number;
  level: AlertLevel;
  targetId: string | null;
  targetLabel: string;
  subjectId: string | null;
  subjectName: string | null;
  value: number;
  assessed: number;
};

/** Raises an alert for every rule/target(/subject) whose configured condition is met by enough assessed students. */
export function evaluateAlerts(rules: readonly AlertRuleInput[], targets: readonly AlertTarget[]): PerformanceAlert[] {
  const alerts: PerformanceAlert[] = [];
  const met = (rule: AlertRuleInput, value: number) =>
    rule.direction === "below" ? value < rule.threshold : value > rule.threshold;
  for (const rule of rules) {
    for (const target of targets.filter((t) => t.level === rule.level)) {
      const push = (value: number | null, stats: GroupStats, subject: SubjectAnalysis | null) => {
        if (value === null || stats.assessed < rule.minimumAssessed || !met(rule, value)) return;
        alerts.push({
          ruleId: rule.id, ruleName: rule.name, severity: rule.severity, metric: rule.metric,
          direction: rule.direction, threshold: rule.threshold, level: target.level, targetId: target.id,
          targetLabel: target.label, subjectId: subject?.subjectId ?? null, subjectName: subject?.subjectName ?? null,
          value, assessed: stats.assessed,
        });
      };
      if (rule.metric === "overall_average" || rule.metric === "overall_average_excluding_capa") {
        const stats = (rule.metric === "overall_average" ? target.analysis.overall.includingCapa : target.analysis.overall.excludingCapa).combined;
        push(stats.averagePercentage, stats, null);
        continue;
      }
      for (const subject of target.analysis.subjects) {
        if (rule.subjectId && subject.subjectId !== rule.subjectId) continue;
        const stats = subject.stats.combined;
        const value = rule.metric === "subject_average" ? stats.averagePercentage
          : rule.metric === "subject_ab_percent" ? stats.ab.percent
          : rule.metric === "subject_abc_percent" ? stats.abc.percent
          : stats.deu.percent;
        push(value, stats, subject);
      }
    }
  }
  return alerts.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === "critical" ? -1 : 1) || a.targetLabel.localeCompare(b.targetLabel));
}

// ───────────────────────── Comparison ─────────────────────────

export type ComparisonSide = { analysis: ScopeAnalysis; config: AnalysisConfig; groups?: GradeGroups };

export type Delta = { base: number | null; other: number | null; change: number | null };
const delta = (base: number | null, other: number | null): Delta => ({
  base, other, change: base !== null && other !== null ? other - base : null,
});

export type SubjectComparison = {
  subjectId: string;
  subjectName: string;
  baseMaximums: number[];
  otherMaximums: number[];
  maximumsDiffer: boolean;
  capaDiffers: boolean;
  includeInOverallDiffers: boolean;
  baseAssessed: number;
  otherAssessed: number;
  average: Delta;
  abPercent: Delta;
  abcPercent: Delta;
  deuPercent: Delta;
  boysAverage: Delta;
  girlsAverage: Delta;
  boysAssessed: { base: number; other: number };
  girlsAssessed: { base: number; other: number };
};

export type ExaminationComparisonResult = {
  gradeScalesMatch: boolean;
  /** Overall figures are like-for-like only when the same subjects feed them and the grade scales match. */
  overallComparable: boolean;
  warnings: string[];
  subjects: SubjectComparison[];
  onlyInBase: string[];
  onlyInOther: string[];
  overall: {
    includingCapa: Delta;
    excludingCapa: Delta;
    boysIncludingCapa: Delta;
    girlsIncludingCapa: Delta;
    boysExcludingCapa: Delta;
    girlsExcludingCapa: Delta;
  };
  gradeDistribution: Array<{ grade: string; baseCount: number; otherCount: number; basePercent: number | null; otherPercent: number | null }>;
  classes: Array<{ classId: string; baseStudents: number; otherStudents: number; including: Delta; excluding: Delta }>;
  participation: { baseStudents: number; otherStudents: number; baseOverallAssessed: number; otherOverallAssessed: number };
};

const sameSet = (a: readonly number[], b: readonly number[]) => a.length === b.length && a.every((v, i) => v === b[i]);

/**
 * Compares two analyses of equivalent scope. Only subjects present in both are
 * compared; anything else is listed, never silently dropped or paired.
 */
export function compareAnalyses(base: ComparisonSide, other: ComparisonSide): ExaminationComparisonResult {
  const warnings: string[] = [];
  const baseSubjects = new Map(base.analysis.subjects.map((s) => [s.subjectId, s]));
  const otherSubjects = new Map(other.analysis.subjects.map((s) => [s.subjectId, s]));

  const subjects: SubjectComparison[] = [];
  for (const [id, b] of baseSubjects) {
    const o = otherSubjects.get(id);
    if (!o) continue;
    const bs = b.stats, os = o.stats;
    const comparison: SubjectComparison = {
      subjectId: id,
      subjectName: o.subjectName,
      baseMaximums: b.maximumMarks,
      otherMaximums: o.maximumMarks,
      maximumsDiffer: !sameSet(b.maximumMarks, o.maximumMarks),
      capaDiffers: b.isCapa !== o.isCapa,
      includeInOverallDiffers: b.includeInOverall !== o.includeInOverall,
      baseAssessed: bs.combined.assessed,
      otherAssessed: os.combined.assessed,
      average: delta(bs.combined.averagePercentage, os.combined.averagePercentage),
      abPercent: delta(bs.combined.ab.percent, os.combined.ab.percent),
      abcPercent: delta(bs.combined.abc.percent, os.combined.abc.percent),
      deuPercent: delta(bs.combined.deu.percent, os.combined.deu.percent),
      boysAverage: delta(bs.boys.averagePercentage, os.boys.averagePercentage),
      girlsAverage: delta(bs.girls.averagePercentage, os.girls.averagePercentage),
      boysAssessed: { base: bs.boys.assessed, other: os.boys.assessed },
      girlsAssessed: { base: bs.girls.assessed, other: os.girls.assessed },
    };
    subjects.push(comparison);
    if (comparison.maximumsDiffer) warnings.push(`${comparison.subjectName}: maximum marks differ (${comparison.baseMaximums.join("/")} vs ${comparison.otherMaximums.join("/")}). Percentages are comparable; raw totals are not.`);
    if (comparison.capaDiffers) warnings.push(`${comparison.subjectName}: CAPA setting differs between the examinations.`);
    if (comparison.includeInOverallDiffers) warnings.push(`${comparison.subjectName}: inclusion in the overall differs between the examinations.`);
  }
  subjects.sort((a, b) => a.subjectName.localeCompare(b.subjectName));
  const onlyInBase = [...baseSubjects.values()].filter((s) => !otherSubjects.has(s.subjectId)).map((s) => s.subjectName).sort();
  const onlyInOther = [...otherSubjects.values()].filter((s) => !baseSubjects.has(s.subjectId)).map((s) => s.subjectName).sort();
  if (onlyInBase.length) warnings.push(`Not compared (only in the first examination): ${onlyInBase.join(", ")}.`);
  if (onlyInOther.length) warnings.push(`Not compared (only in the second examination): ${onlyInOther.join(", ")}.`);

  const scale = (side: ComparisonSide) => [...side.config.gradeBoundaries].sort((a, b) => a.grade.localeCompare(b.grade)).map((g) => `${g.grade}:${g.minimumPercent}`).join("|");
  const gradeScalesMatch = scale(base) === scale(other);
  if (!gradeScalesMatch) warnings.push("The examinations used different grade boundaries, so grade distributions and AB/ABC/DEU figures are not like-for-like.");
  const overallSubjects = (side: ComparisonSide) => side.analysis.subjects.filter((s) => s.includeInOverall).map((s) => `${s.subjectId}:${s.isCapa}`).sort().join("|");
  const sameOverallSubjects = overallSubjects(base) === overallSubjects(other);
  if (!sameOverallSubjects) warnings.push("Different subjects feed the overall result in the two examinations, so overall figures are not like-for-like.");
  const overallComparable = gradeScalesMatch && sameOverallSubjects;

  const bo = base.analysis.overall, oo = other.analysis.overall;
  const grades = new Map<string, { baseCount: number; otherCount: number; basePercent: number | null; otherPercent: number | null }>();
  for (const g of bo.includingCapa.combined.gradeDistribution) grades.set(g.grade, { baseCount: g.count, basePercent: g.percent, otherCount: 0, otherPercent: null });
  for (const g of oo.includingCapa.combined.gradeDistribution) {
    const row = grades.get(g.grade) ?? { baseCount: 0, basePercent: null, otherCount: 0, otherPercent: null };
    grades.set(g.grade, { ...row, otherCount: g.count, otherPercent: g.percent });
  }
  const classIds = new Set([...base.analysis.classes.map((c) => c.classId), ...other.analysis.classes.map((c) => c.classId)]);
  const classOf = (side: ComparisonSide, id: string) => side.analysis.classes.find((c) => c.classId === id);
  const bothStudentCounts = { base: base.analysis.studentCount, other: other.analysis.studentCount };
  if (bothStudentCounts.base !== bothStudentCounts.other) warnings.push(`The number of participating students differs (${bothStudentCounts.base} vs ${bothStudentCounts.other}).`);

  return {
    gradeScalesMatch,
    overallComparable,
    warnings,
    subjects,
    onlyInBase,
    onlyInOther,
    overall: {
      includingCapa: delta(bo.includingCapa.combined.averagePercentage, oo.includingCapa.combined.averagePercentage),
      excludingCapa: delta(bo.excludingCapa.combined.averagePercentage, oo.excludingCapa.combined.averagePercentage),
      boysIncludingCapa: delta(bo.includingCapa.boys.averagePercentage, oo.includingCapa.boys.averagePercentage),
      girlsIncludingCapa: delta(bo.includingCapa.girls.averagePercentage, oo.includingCapa.girls.averagePercentage),
      boysExcludingCapa: delta(bo.excludingCapa.boys.averagePercentage, oo.excludingCapa.boys.averagePercentage),
      girlsExcludingCapa: delta(bo.excludingCapa.girls.averagePercentage, oo.excludingCapa.girls.averagePercentage),
    },
    gradeDistribution: [...grades.entries()].map(([grade, row]) => ({ grade, ...row })),
    classes: [...classIds].map((classId) => {
      const b = classOf(base, classId), o = classOf(other, classId);
      return {
        classId,
        baseStudents: b?.students ?? 0,
        otherStudents: o?.students ?? 0,
        including: delta(b?.overallIncludingCapa.averagePercentage ?? null, o?.overallIncludingCapa.averagePercentage ?? null),
        excluding: delta(b?.overallExcludingCapa.averagePercentage ?? null, o?.overallExcludingCapa.averagePercentage ?? null),
      };
    }),
    participation: {
      baseStudents: bothStudentCounts.base,
      otherStudents: bothStudentCounts.other,
      baseOverallAssessed: bo.includingCapa.combined.assessed,
      otherOverallAssessed: oo.includingCapa.combined.assessed,
    },
  };
}
