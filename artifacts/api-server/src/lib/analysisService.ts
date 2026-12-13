import { and, asc, eq } from "drizzle-orm";
import {
  auditLogsTable,
  db,
  performanceAlertRulesTable,
  schoolAnalysisSettingsTable,
  subjectsTable,
} from "@workspace/db";
import {
  analyseScope,
  buildStudentRecords,
  compareAnalyses,
  evaluateAlerts,
  rankOverall,
  rankSubject,
  type AlertLevel,
  type AlertMetric,
  type AlertTarget,
  type GradeGroups,
  type StudentOverall,
} from "./analysisEngine";
import {
  allScopes,
  analysisAccess,
  assertScopeAllowed,
  loadExaminationDataset,
  loadGradeGroups,
  resolveScope,
  type AnalysisScopeInput,
  type AnalysisViewer,
  type ExaminationDataset,
  type ResolvedScope,
} from "./analysisData";
import { GRADE_CODES } from "./academicValidation";
import { ExaminationError } from "./examinationErrors";

const GROUP_LABELS = { ab: "AB", abc: "ABC", deu: "DEU" } as const;

function definitions(groups: GradeGroups, isDefault: boolean, dataset: ExaminationDataset) {
  return {
    ab: [...groups.ab],
    abc: [...groups.abc],
    deu: [...groups.deu],
    isDefault,
    gradeBoundaries: [...dataset.config.gradeBoundaries].sort((a, b) => b.minimumPercent - a.minimumPercent),
    departmentMapping: dataset.departmentMapping,
  };
}

function scopeSummary(scope: ResolvedScope) {
  return {
    level: scope.level,
    id: scope.id,
    label: scope.label,
    studentCount: scope.students.length,
    classCount: scope.classes.length,
  };
}

function examinationSummary(dataset: ExaminationDataset) {
  const e = dataset.examination;
  return { id: e.id, name: e.name, academicYearName: e.academicYearName, status: e.status, resultsPublished: e.resultsPublished };
}

async function prepare(input: {
  schoolId: string; examinationId: string; viewer: AnalysisViewer; scope: AnalysisScopeInput;
}) {
  const dataset = await loadExaminationDataset(input.schoolId, input.examinationId);
  const access = await analysisAccess(input.viewer, dataset);
  // Resolve first so an unknown class/standard/department is a validation error, then check permission.
  const scope = resolveScope(dataset, input.scope);
  assertScopeAllowed(access, { level: scope.level, id: scope.id });
  const { groups, isDefault } = await loadGradeGroups(input.schoolId);
  return { dataset, scope, groups, isDefault, access };
}

// ───────────────────────── Report ─────────────────────────

export async function getAnalysisReport(input: {
  schoolId: string; examinationId: string; viewer: AnalysisViewer; scope: AnalysisScopeInput;
}) {
  const { dataset, scope, groups, isDefault } = await prepare(input);
  const analysis = analyseScope(scope.students, dataset.config, dataset.marks, groups);
  const labelOf = new Map(dataset.classes.map((c) => [c.classId, c]));
  return {
    examination: examinationSummary(dataset),
    scope: scopeSummary(scope),
    definitions: definitions(groups, isDefault, dataset),
    markCounts: analysis.markCounts,
    subjects: analysis.subjects,
    overall: analysis.overall,
    classes: analysis.classes
      .map((c) => ({ ...c, label: labelOf.get(c.classId)?.label ?? "Class", standardNumber: labelOf.get(c.classId)?.standardNumber ?? 0 }))
      .sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true })),
  };
}

// ───────────────────────── Rankings ─────────────────────────

const brief = (o: StudentOverall) => ({
  totalObtained: o.totalObtained, totalPossible: o.totalPossible, percentage: o.percentage,
  provisionalPercentage: o.provisionalPercentage, grade: o.grade, complete: o.complete, pendingSubjects: o.pendingSubjects,
});

export async function getRankings(input: {
  schoolId: string; examinationId: string; viewer: AnalysisViewer; scope: AnalysisScopeInput; subjectId?: string | null;
}) {
  const { dataset, scope } = await prepare(input);
  const records = buildStudentRecords(scope.students, dataset.config, dataset.marks);
  const classLabel = new Map(dataset.classes.map((c) => [c.classId, c.label]));
  const base = (student: (typeof records)[number]["student"]) => ({
    studentId: student.studentId, studentNumber: student.studentNumber, fullName: student.fullName,
    gender: student.gender, classId: student.classId, classLabel: classLabel.get(student.classId) ?? "",
  });

  if (input.subjectId) {
    const subject = dataset.config.subjects.find((s) => s.subjectId === input.subjectId);
    if (!subject) throw new ExaminationError("validation", "That subject is not part of this examination.");
    const rows = rankSubject(records, input.subjectId);
    if (rows.length === 0) throw new ExaminationError("validation", "That subject does not apply to the selected students.");
    return {
      kind: "subject" as const,
      examination: examinationSummary(dataset),
      scope: scopeSummary(scope),
      subject: { subjectId: subject.subjectId, subjectName: subject.subjectName },
      rankedCount: rows.filter((r) => r.rank !== null).length,
      unrankedCount: rows.filter((r) => r.rank === null).length,
      rows: rows.map((r) => ({
        ...base(r.student), rank: r.rank, rankExcludingCapa: null, classRank: r.classRank,
        overallIncludingCapa: null, overallExcludingCapa: null,
        subjectMarks: r.marks, subjectMaximum: r.maximumMarks, subjectPercentage: r.percentage, subjectGrade: r.grade,
      })),
    };
  }
  const rows = rankOverall(records);
  return {
    kind: "overall" as const,
    examination: examinationSummary(dataset),
    scope: scopeSummary(scope),
    subject: null,
    rankedCount: rows.filter((r) => r.rank !== null).length,
    unrankedCount: rows.filter((r) => r.rank === null).length,
    rows: rows.map((r) => ({
      ...base(r.student), rank: r.rank, rankExcludingCapa: r.rankExcludingCapa, classRank: r.classRank,
      overallIncludingCapa: brief(r.including), overallExcludingCapa: brief(r.excluding),
      subjectMarks: null, subjectMaximum: null, subjectPercentage: null, subjectGrade: null,
    })),
  };
}

// ───────────────────────── Scopes available to a viewer ─────────────────────────

export async function listAnalysisScopes(input: { schoolId: string; examinationId: string; viewer: AnalysisViewer }) {
  const dataset = await loadExaminationDataset(input.schoolId, input.examinationId);
  const access = await analysisAccess(input.viewer, dataset);
  return {
    examination: examinationSummary(dataset),
    available: access.denied === null,
    message: access.denied,
    scopes: access.denied ? [] : allScopes(dataset).filter((scope) => access.allows(scope)),
    subjects: [...new Map(dataset.config.subjects.map((s) => [s.subjectId, s.subjectName])).entries()]
      .map(([subjectId, subjectName]) => ({ subjectId, subjectName }))
      .sort((a, b) => a.subjectName.localeCompare(b.subjectName)),
  };
}

// ───────────────────────── Settings ─────────────────────────

export function validateGradeGroups(groups: { ab: string[]; abc: string[]; deu: string[] }): { ab: string[]; abc: string[]; deu: string[] } {
  const valid = new Set<string>(GRADE_CODES);
  const out: Record<string, string[]> = {};
  for (const key of ["ab", "abc", "deu"] as const) {
    const unique = [...new Set(groups[key].map((g) => g.trim().toUpperCase()))];
    if (unique.length === 0) throw new ExaminationError("validation", `${GROUP_LABELS[key]} must include at least one grade.`);
    if (unique.some((g) => !valid.has(g))) throw new ExaminationError("validation", `${GROUP_LABELS[key]} contains an unknown grade. Use letters A to U.`);
    out[key] = unique;
  }
  return out as { ab: string[]; abc: string[]; deu: string[] };
}

export async function getAnalysisSettings(schoolId: string) {
  const { groups, isDefault } = await loadGradeGroups(schoolId);
  return { ab: [...groups.ab], abc: [...groups.abc], deu: [...groups.deu], isDefault };
}

export async function saveAnalysisSettings(input: { schoolId: string; actorUserId: string; groups: { ab: string[]; abc: string[]; deu: string[] } }) {
  const groups = validateGradeGroups(input.groups);
  const previous = await loadGradeGroups(input.schoolId);
  await db.transaction(async (tx) => {
    await tx
      .insert(schoolAnalysisSettingsTable)
      .values({ schoolId: input.schoolId, gradeGroups: groups, updatedByUserId: input.actorUserId })
      .onConflictDoUpdate({
        target: schoolAnalysisSettingsTable.schoolId,
        set: { gradeGroups: groups, updatedByUserId: input.actorUserId, updatedAt: new Date() },
      });
    await tx.insert(auditLogsTable).values({
      actorUserId: input.actorUserId, schoolId: input.schoolId, action: "analysis.settings_updated",
      targetType: "school_analysis_settings", targetId: input.schoolId, targetName: "AB / ABC / DEU definitions",
      metadata: { previous: previous.groups, next: groups },
    });
  });
  return getAnalysisSettings(input.schoolId);
}

// ───────────────────────── Alert rules ─────────────────────────

export type AlertRuleInput = {
  name: string; metric: AlertMetric; direction: "below" | "above"; threshold: number; level: AlertLevel;
  subjectId?: string | null; minimumAssessed: number; severity: "warning" | "critical"; isActive: boolean;
};

async function validateRule(schoolId: string, rule: AlertRuleInput) {
  const name = rule.name.trim().replace(/\s+/g, " ");
  if (name.length < 2 || name.length > 120) throw new ExaminationError("validation", "The rule name must be between 2 and 120 characters.");
  if (!Number.isFinite(rule.threshold) || rule.threshold < 0 || rule.threshold > 100) throw new ExaminationError("validation", "The threshold must be a percentage between 0 and 100.");
  if (Math.round(rule.threshold * 100) / 100 !== rule.threshold) throw new ExaminationError("validation", "Use at most two decimal places for the threshold.");
  if (!Number.isInteger(rule.minimumAssessed) || rule.minimumAssessed < 1 || rule.minimumAssessed > 100000) throw new ExaminationError("validation", "The minimum number of assessed students must be a whole number of at least 1.");
  const overallMetric = rule.metric === "overall_average" || rule.metric === "overall_average_excluding_capa";
  let subjectId: string | null = overallMetric ? null : (rule.subjectId ?? null);
  if (subjectId) {
    const [subject] = await db.select({ id: subjectsTable.id }).from(subjectsTable).where(and(eq(subjectsTable.id, subjectId), eq(subjectsTable.schoolId, schoolId))).limit(1);
    if (!subject) throw new ExaminationError("validation", "That subject does not belong to this school.");
  }
  if (overallMetric) subjectId = null;
  return { ...rule, name, subjectId };
}

const serializeRule = (row: typeof performanceAlertRulesTable.$inferSelect) => ({
  id: row.id, name: row.name, metric: row.metric, direction: row.direction, threshold: Number(row.threshold),
  level: row.level, subjectId: row.subjectId, minimumAssessed: row.minimumAssessed, severity: row.severity,
  isActive: row.isActive, createdAt: row.createdAt, updatedAt: row.updatedAt,
});

export async function listAlertRules(schoolId: string) {
  const rows = await db.select().from(performanceAlertRulesTable).where(eq(performanceAlertRulesTable.schoolId, schoolId)).orderBy(asc(performanceAlertRulesTable.createdAt));
  return rows.map(serializeRule);
}

async function auditRule(actorUserId: string, schoolId: string, action: string, row: { id: string; name: string }, metadata: Record<string, unknown>) {
  await db.insert(auditLogsTable).values({ actorUserId, schoolId, action, targetType: "performance_alert_rule", targetId: row.id, targetName: row.name, metadata });
}

export async function createAlertRule(input: { schoolId: string; actorUserId: string; rule: AlertRuleInput }) {
  const rule = await validateRule(input.schoolId, input.rule);
  const [row] = await db.insert(performanceAlertRulesTable).values({
    schoolId: input.schoolId, name: rule.name, metric: rule.metric, direction: rule.direction, threshold: rule.threshold.toFixed(2),
    level: rule.level, subjectId: rule.subjectId, minimumAssessed: rule.minimumAssessed, severity: rule.severity,
    isActive: rule.isActive, createdByUserId: input.actorUserId,
  }).returning();
  await auditRule(input.actorUserId, input.schoolId, "analysis.alert_rule_created", row!, { rule: serializeRule(row!) });
  return serializeRule(row!);
}

export async function updateAlertRule(input: { schoolId: string; actorUserId: string; ruleId: string; rule: AlertRuleInput }) {
  const [existing] = await db.select().from(performanceAlertRulesTable).where(and(eq(performanceAlertRulesTable.id, input.ruleId), eq(performanceAlertRulesTable.schoolId, input.schoolId))).limit(1);
  if (!existing) throw new ExaminationError("not_found", "Alert rule not found.");
  const rule = await validateRule(input.schoolId, input.rule);
  const [row] = await db.update(performanceAlertRulesTable).set({
    name: rule.name, metric: rule.metric, direction: rule.direction, threshold: rule.threshold.toFixed(2), level: rule.level,
    subjectId: rule.subjectId, minimumAssessed: rule.minimumAssessed, severity: rule.severity, isActive: rule.isActive,
  }).where(eq(performanceAlertRulesTable.id, existing.id)).returning();
  await auditRule(input.actorUserId, input.schoolId, "analysis.alert_rule_updated", row!, { previous: serializeRule(existing), next: serializeRule(row!) });
  return serializeRule(row!);
}

export async function deleteAlertRule(input: { schoolId: string; actorUserId: string; ruleId: string }) {
  const [existing] = await db.select().from(performanceAlertRulesTable).where(and(eq(performanceAlertRulesTable.id, input.ruleId), eq(performanceAlertRulesTable.schoolId, input.schoolId))).limit(1);
  if (!existing) throw new ExaminationError("not_found", "Alert rule not found.");
  await db.delete(performanceAlertRulesTable).where(eq(performanceAlertRulesTable.id, existing.id));
  await auditRule(input.actorUserId, input.schoolId, "analysis.alert_rule_deleted", existing, { rule: serializeRule(existing) });
}

// ───────────────────────── Alerts for an examination ─────────────────────────

export async function getPerformanceAlerts(input: { schoolId: string; examinationId: string; viewer: AnalysisViewer; now?: Date }) {
  if (input.viewer.scope === "teacher") {
    throw new ExaminationError("forbidden", "Performance alerts are available to Super Teachers and heads of department.");
  }
  const dataset = await loadExaminationDataset(input.schoolId, input.examinationId);
  const access = await analysisAccess(input.viewer, dataset);
  if (access.denied) throw new ExaminationError("forbidden", access.denied);
  const { groups } = await loadGradeGroups(input.schoolId);
  const rules = (await listAlertRules(input.schoolId)).filter((rule) => rule.isActive);
  const base = {
    examination: examinationSummary(dataset),
    rulesEvaluated: rules.length,
    generatedAt: input.now ?? new Date(),
  };
  if (rules.length === 0) return { ...base, alerts: [] };

  const levels = new Set(rules.map((rule) => rule.level));
  const targets: AlertTarget[] = [];
  for (const scopeOption of allScopes(dataset)) {
    if (!levels.has(scopeOption.level) || !access.allows(scopeOption)) continue;
    const scope = resolveScope(dataset, scopeOption);
    targets.push({ level: scope.level, id: scope.id, label: scope.label, analysis: analyseScope(scope.students, dataset.config, dataset.marks, groups) });
  }
  const alerts = evaluateAlerts(rules, targets);
  return { ...base, alerts };
}

// ───────────────────────── Comparison ─────────────────────────

export async function compareExaminations(input: {
  schoolId: string; baseExaminationId: string; otherExaminationId: string; viewer: AnalysisViewer; scope: AnalysisScopeInput;
}) {
  if (input.baseExaminationId === input.otherExaminationId) throw new ExaminationError("validation", "Choose two different examinations to compare.");
  if (input.viewer.scope === "teacher") throw new ExaminationError("forbidden", "Examination comparison is available to Super Teachers and heads of department.");
  const [baseData, otherData] = await Promise.all([
    loadExaminationDataset(input.schoolId, input.baseExaminationId),
    loadExaminationDataset(input.schoolId, input.otherExaminationId),
  ]);
  const { groups, isDefault } = await loadGradeGroups(input.schoolId);
  const sides = [];
  const scopes = [];
  for (const dataset of [baseData, otherData]) {
    const access = await analysisAccess(input.viewer, dataset);
    let scope: ResolvedScope;
    try {
      scope = resolveScope(dataset, input.scope);
    } catch (error) {
      if (error instanceof ExaminationError && error.code === "validation") {
        throw new ExaminationError("validation", `${error.message.replace(" did not take part in this examination.", "")} did not take part in "${dataset.examination.name}", so the two cannot be compared for it.`);
      }
      throw error;
    }
    assertScopeAllowed(access, { level: scope.level, id: scope.id });
    scopes.push(scope);
    sides.push({
      analysis: analyseScope(scope.students, dataset.config, dataset.marks, groups),
      config: dataset.config,
    });
  }
  const comparison = compareAnalyses(sides[0]!, sides[1]!);
  const classes = new Map<string, string>();
  for (const dataset of [baseData, otherData]) for (const c of dataset.classes) classes.set(c.classId, c.label);
  return {
    base: { ...examinationSummary(baseData), classCount: scopes[0]!.classes.length },
    other: { ...examinationSummary(otherData), classCount: scopes[1]!.classes.length },
    scope: scopeSummary(scopes[1]!),
    definitions: { ab: [...groups.ab], abc: [...groups.abc], deu: [...groups.deu], isDefault },
    ...comparison,
    classes: comparison.classes
      .map((c) => ({ ...c, label: classes.get(c.classId) ?? "Class" }))
      .sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true })),
  };
}
