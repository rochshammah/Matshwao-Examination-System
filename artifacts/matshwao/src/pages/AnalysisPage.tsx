import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link } from "wouter";
import {
  getGetPerformanceAlertsQueryKey,
  getListAnalysisScopesQueryKey,
  useGetExaminationAnalysis,
  useGetExaminationRankings,
  useGetPerformanceAlerts,
  useListAnalysisScopes,
  useListExaminations,
} from "@workspace/api-client-react";
import type {
  AnalysisReport, CurrentUser, GenderBreakdown, GroupStats, SubjectAnalysis,
} from "@workspace/api-client-react";
import {
  Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import { AlertTriangle, BarChart3, GitCompareArrows, LockKeyhole, RefreshCw } from "lucide-react";
import AnalysisSettingsPanel from "./AnalysisSettingsPanel";
import { band, dash, num, parseScopeKey, pct, scopeKey } from "./analysisFormat";
import { errorMessage } from "./examinationUi";
import { useSchoolScope } from "./schoolScope";

type Tab = "overview" | "subjects" | "overall" | "grades" | "rankings" | "alerts" | "settings";
const COLORS = { combined: "#245f50", boys: "#3b6fb6", girls: "#c0507a" };

export default function AnalysisPage({ current }: { current: CurrentUser }) {
  const scope = useSchoolScope(current);
  const picker = (scope.options.length > 1 || current.platformRole === "platform_admin") && (
    <label className="academic-school-picker"><span>School workspace</span>
      <select value={scope.schoolId} onChange={(e) => scope.setSelected(e.target.value)} data-testid="select-analysis-school">
        <option value="">Select a school</option>{scope.options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
      </select>
    </label>
  );
  return (
    <div className="analysis-page" data-testid="analysis-page">
      <div className="page-heading">
        <div><div className="eyebrow">ACADEMIC ANALYSIS</div><h1>Performance analysis</h1>
          <p>Subjects, overall results, gender, grades, rankings and alerts, from the examination's own saved configuration.</p></div>
        {scope.schoolId && <div className="heading-action"><Link href="/analysis/compare" className="button-secondary" data-testid="link-compare"><GitCompareArrows size={14} /> Compare examinations</Link></div>}
      </div>
      {picker}
      {!scope.schoolId
        ? !scope.loading && <div className="student-empty"><BarChart3 size={24} /><h2>Choose a school</h2><p>Analysis belongs to one school.</p></div>
        : <AnalysisWorkspace schoolId={scope.schoolId} canManage={scope.canManage} role={scope.role} />}
    </div>
  );
}

function AnalysisWorkspace({ schoolId, canManage, role }: { schoolId: string; canManage: boolean; role?: string }) {
  const exams = useListExaminations(schoolId);
  const [examId, setExamId] = useState("");
  const [key, setKey] = useState("");
  const [tab, setTab] = useState<Tab>("overview");

  const options = (exams.data ?? []).filter((e) => e.status !== "archived" || canManage);
  const activeExam = options.find((e) => e.id === examId) ?? options[0];
  const effectiveExam = activeExam?.id ?? "";
  const scopes = useListAnalysisScopes(schoolId, effectiveExam, { query: { queryKey: getListAnalysisScopesQueryKey(schoolId, effectiveExam), enabled: Boolean(effectiveExam) } });
  const available = scopes.data?.scopes ?? [];
  const activeScope = available.find((s) => scopeKey(s) === key) ?? available[0];
  const activeKey = activeScope ? scopeKey(activeScope) : "";

  const analysis = useGetExaminationAnalysis();
  const run = () => {
    if (effectiveExam && activeKey) analysis.mutate({ schoolId, examinationId: effectiveExam, data: { scope: parseScopeKey(activeKey) } });
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(run, [schoolId, effectiveExam, activeKey]);

  const tabs: Array<[Tab, string]> = [
    ["overview", "Overview"], ["subjects", "Subjects"], ["overall", "Overall"], ["grades", "Grades"], ["rankings", "Rankings"],
    ...(role !== "teacher" ? [["alerts", "Alerts"] as [Tab, string]] : []),
    ...(canManage ? [["settings", "Settings"] as [Tab, string]] : []),
  ];
  const report = analysis.data;

  if (exams.isLoading) return <div className="surface skeleton" style={{ minHeight: 160 }} />;
  if (options.length === 0) return <div className="student-empty"><BarChart3 size={24} /><h2>No examinations to analyse</h2><p>{role === "teacher" ? "You can analyse your classes once results are published." : "Create and complete an examination first."}</p></div>;

  return <>
    <section className="surface analysis-controls">
      <label>Examination
        <select value={effectiveExam} onChange={(e) => { setExamId(e.target.value); setKey(""); }} data-testid="select-analysis-exam">
          {options.map((e) => <option key={e.id} value={e.id}>{e.academicYearName} · {e.name}{e.resultsPublished ? " (published)" : ""}</option>)}
        </select></label>
      <label>Analyse
        <select value={activeKey} onChange={(e) => setKey(e.target.value)} disabled={available.length === 0} data-testid="select-analysis-scope">
          {available.map((s) => <option key={scopeKey(s)} value={scopeKey(s)}>{s.level === "school" ? "Whole school" : `${s.level === "department" ? "Department: " : s.level === "standard" ? "" : "Class: "}${s.label}`}</option>)}
        </select></label>
      <button className="button-secondary" onClick={run} disabled={analysis.isPending || !activeKey} data-testid="button-refresh-analysis"><RefreshCw size={14} className={analysis.isPending ? "spin" : ""} /> Refresh</button>
    </section>

    {scopes.data && !scopes.data.available && <div className="academic-notice" role="status" data-testid="banner-analysis-unavailable"><LockKeyhole size={14} /> <span>{scopes.data.message}</span></div>}

    {activeScope && <nav className="analysis-tabs" role="tablist">{tabs.map(([id, label]) => <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? "active" : ""} onClick={() => setTab(id)} data-testid={`tab-${id}`}>{label}</button>)}</nav>}

    {activeScope && tab === "settings" && canManage ? <AnalysisSettingsPanel schoolId={schoolId} /> : activeScope && (analysis.isError
      ? <div className="academic-notice error" role="alert" data-testid="error-analysis">{errorMessage(analysis.error, "The analysis could not be loaded.")}</div>
      : !report ? <div className="surface skeleton" style={{ minHeight: 220 }} />
      : <div className={analysis.isPending ? "analysis-stale" : ""} data-testid="analysis-report">
          {tab === "overview" && <Overview report={report} />}
          {tab === "subjects" && <SubjectsTab report={report} />}
          {tab === "overall" && <OverallTab report={report} />}
          {tab === "grades" && <GradesTab report={report} />}
          {tab === "rankings" && <RankingsTab schoolId={schoolId} examinationId={effectiveExam} scopeKey={activeKey} report={report} />}
          {tab === "alerts" && <AlertsTab schoolId={schoolId} examinationId={effectiveExam} canManage={canManage} />}
        </div>)}
  </>;
}

// ───────────────────────── Overview ─────────────────────────

function Tile({ label, value, hint, testId }: { label: string; value: ReactNode; hint?: string; testId?: string }) {
  return <div className="surface analysis-tile"><b data-testid={testId}>{value}</b><span>{label}</span>{hint && <small>{hint}</small>}</div>;
}

function Overview({ report }: { report: AnalysisReport }) {
  const m = report.markCounts;
  const c = report.overall.completionIncludingCapa;
  const mixed = report.subjects.filter((s) => s.mixedMaximums);
  return <div className="analysis-stack">
    <div className="exam-summary">
      <Tile label="Students" value={report.scope.studentCount} hint={`${report.scope.classCount} class${report.scope.classCount === 1 ? "" : "es"} · ${report.scope.label}`} testId="tile-students" />
      <Tile label="Marks entered" value={m.entered} hint={`of ${m.expected} expected`} testId="tile-entered" />
      <Tile label="Entered as zero" value={m.enteredZero} hint="Genuine zeros: counted as assessed" testId="tile-zero" />
      <Tile label="Pending (blank)" value={m.pending} hint="Not entered: never counted as zero" testId="tile-pending" />
    </div>
    <section className="surface analysis-section">
      <div className="section-head"><div><span className="eyebrow">OVERALL RESULTS</span><h2>Who has a complete result</h2></div></div>
      <div className="analysis-bar" title={`${c.complete} complete, ${c.incomplete} incomplete, ${c.notStarted} not started`}>
        <span style={{ width: `${c.students ? (c.complete / c.students) * 100 : 0}%` }} className="bar-complete" />
        <span style={{ width: `${c.students ? (c.incomplete / c.students) * 100 : 0}%` }} className="bar-incomplete" />
      </div>
      <p className="exam-hint"><b data-testid="text-complete">{c.complete}</b> complete · <b data-testid="text-incomplete">{c.incomplete}</b> incomplete (some subjects still pending) · <b data-testid="text-not-started">{c.notStarted}</b> not started. Only complete results are used in overall averages, grades and rankings.</p>
    </section>
    <section className="surface analysis-section">
      <div className="section-head"><div><span className="eyebrow">DEFINITIONS</span><h2>How these figures are calculated</h2></div></div>
      <ul className="analysis-notes">
        <li>Percentages use each subject's configured maximum from this examination's saved configuration.</li>
        <li>Overall % = total marks obtained ÷ total possible marks × 100. "Excluding CAPA" removes CAPA subjects from both the marks and the maximum.</li>
        <li><b>AB</b> = {report.definitions.ab.join(", ")} · <b>ABC</b> = {report.definitions.abc.join(", ")} · <b>DEU</b> = {report.definitions.deu.join(", ")}, as a percentage of <i>assessed</i> students{report.definitions.isDefault ? " (initial definitions)" : " (school-defined)"}.</li>
        <li>Grades use this examination's own boundaries; later changes to the school's grading scale do not alter it.</li>
        {report.definitions.departmentMapping === "current" && <li>This examination predates saved department membership, so department figures use the school's current setup.</li>}
        {mixed.length > 0 && <li className="note-warn"><AlertTriangle size={12} /> {mixed.map((s) => `${s.subjectName} (${s.maximumMarks.join(" / ")})`).join(", ")} have different maximum marks across the standards analysed. Percentages remain comparable; raw totals are summed.</li>}
      </ul>
    </section>
    {report.classes.length > 1 && <ClassTable report={report} />}
  </div>;
}

function ClassTable({ report }: { report: AnalysisReport }) {
  return <section className="surface analysis-section" data-testid="table-classes">
    <div className="section-head"><div><span className="eyebrow">CLASS PERFORMANCE</span><h2>By class</h2></div></div>
    <div className="table-wrap"><table className="data-table"><thead><tr><th>Class</th><th>Students</th><th>Complete</th><th>Overall avg (incl. CAPA)</th><th>Overall avg (excl. CAPA)</th><th>AB%</th><th>DEU%</th></tr></thead>
      <tbody>{report.classes.map((c) => <tr key={c.classId}>
        <td><b>{c.label}</b></td><td>{c.students}</td><td>{c.completionIncludingCapa.complete}/{c.completionIncludingCapa.students}</td>
        <td>{pct(c.overallIncludingCapa.averagePercentage)}</td><td>{pct(c.overallExcludingCapa.averagePercentage)}</td>
        <td>{band(c.overallIncludingCapa.ab, c.overallIncludingCapa.assessed)}</td><td>{band(c.overallIncludingCapa.deu, c.overallIncludingCapa.assessed)}</td></tr>)}</tbody></table></div>
  </section>;
}

// ───────────────────────── Subjects ─────────────────────────

function groupRows(label: string, g: GroupStats, testId: string) {
  return <tr className={`analysis-group analysis-group-${label.toLowerCase()}`} key={`${testId}-${label}`} data-testid={`${testId}-${label.toLowerCase()}`}>
    <td>{label}</td><td>{g.assessed}<small className="table-muted"> / {g.expected}</small></td><td>{g.pending}</td><td>{g.enteredZero}</td>
    <td>{num(g.totalObtained)} / {num(g.totalPossible)}</td><td><b>{pct(g.averagePercentage)}</b></td>
    <td>{g.highest ? `${num(g.highest.marks)}/${num(g.highest.maximumMarks)}` : dash}</td><td>{g.lowest ? `${num(g.lowest.marks)}/${num(g.lowest.maximumMarks)}` : dash}</td>
    <td>{band(g.ab, g.assessed)}</td><td>{band(g.abc, g.assessed)}</td><td>{band(g.deu, g.assessed)}</td></tr>;
}

function SubjectsTab({ report }: { report: AnalysisReport }) {
  const chart = report.subjects.map((s) => ({ name: s.subjectName, Combined: round(s.stats.combined.averagePercentage), Boys: round(s.stats.boys.averagePercentage), Girls: round(s.stats.girls.averagePercentage) }));
  return <div className="analysis-stack">
    <section className="surface analysis-section">
      <div className="section-head"><div><span className="eyebrow">AVERAGE PERCENTAGE</span><h2>Subjects, boys vs girls</h2></div></div>
      <GroupedChart data={chart} keys={["Combined", "Boys", "Girls"]} unit="%" />
    </section>
    <section className="surface analysis-section">
      <div className="section-head"><div><span className="eyebrow">SUBJECT ANALYSIS</span><h2>Every subject</h2></div><span className="quiet-count">Percentages use assessed students</span></div>
      <div className="table-wrap"><table className="data-table analysis-table" data-testid="table-subjects">
        <thead><tr><th>Subject / group</th><th>Assessed / expected</th><th>Pending</th><th>Zeros</th><th>Total obtained / possible</th><th>Average %</th><th>Highest</th><th>Lowest</th><th>AB%</th><th>ABC%</th><th>DEU%</th></tr></thead>
        <tbody>{report.subjects.map((s) => <SubjectRows key={s.subjectId} subject={s} />)}</tbody></table></div>
    </section>
  </div>;
}

function SubjectRows({ subject }: { subject: SubjectAnalysis }) {
  return <>
    <tr className="analysis-subject-row"><td colSpan={11}><b>{subject.subjectName}</b>{" "}
      <small className="table-muted">out of {subject.maximumMarks.join(" / ")}{subject.isCapa ? " · CAPA" : ""}{!subject.includeInOverall ? " · not in overall" : ""}{subject.mixedMaximums ? " · mixed maximums" : ""}</small></td></tr>
    {groupRows("Combined", subject.stats.combined, `subject-${subject.subjectName}`)}
    {groupRows("Boys", subject.stats.boys, `subject-${subject.subjectName}`)}
    {groupRows("Girls", subject.stats.girls, `subject-${subject.subjectName}`)}
  </>;
}

const round = (v: number | null) => (v === null ? 0 : Math.round(v * 10) / 10);

function GroupedChart({ data, keys, unit }: { data: Array<Record<string, string | number>>; keys: string[]; unit: string }) {
  if (data.length === 0) return <p className="exam-hint">Nothing to chart yet.</p>;
  return <div className="analysis-chart" role="img" aria-label="Bar chart"><ResponsiveContainer width="100%" height={280}>
    <BarChart data={data} margin={{ top: 8, right: 12, left: -8, bottom: 4 }}>
      <CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey="name" tick={{ fontSize: 11 }} interval={0} /><YAxis tick={{ fontSize: 11 }} unit={unit} />
      <Tooltip /><Legend />
      {keys.map((k) => <Bar key={k} dataKey={k} fill={COLORS[k.toLowerCase() as keyof typeof COLORS] ?? "#888"} radius={[3, 3, 0, 0]} />)}
    </BarChart></ResponsiveContainer></div>;
}

// ───────────────────────── Overall ─────────────────────────

function OverallCard({ title, breakdown, completion, testId }: { title: string; breakdown: GenderBreakdown; completion: { complete: number; incomplete: number; notStarted: number; students: number }; testId: string }) {
  return <section className="surface analysis-section" data-testid={testId}>
    <div className="section-head"><div><span className="eyebrow">OVERALL</span><h2>{title}</h2></div><span className="quiet-count">{completion.complete} of {completion.students} complete</span></div>
    <div className="table-wrap"><table className="data-table analysis-table"><thead><tr><th>Group</th><th>Assessed / students</th><th>Pending</th><th>Zeros</th><th>Total obtained / possible</th><th>Average %</th><th>Highest</th><th>Lowest</th><th>AB%</th><th>ABC%</th><th>DEU%</th></tr></thead>
      <tbody>{groupRows("Combined", breakdown.combined, testId)}{groupRows("Boys", breakdown.boys, testId)}{groupRows("Girls", breakdown.girls, testId)}</tbody></table></div>
    {breakdown.otherCount > 0 && <p className="exam-hint">{breakdown.otherCount} student{breakdown.otherCount === 1 ? "" : "s"} of another or unspecified gender are included in Combined only.</p>}
  </section>;
}

function OverallTab({ report }: { report: AnalysisReport }) {
  const o = report.overall;
  return <div className="analysis-stack">
    <OverallCard title="Including CAPA" breakdown={o.includingCapa} completion={o.completionIncludingCapa} testId="overall-incl" />
    <OverallCard title="Excluding CAPA" breakdown={o.excludingCapa} completion={o.completionExcludingCapa} testId="overall-excl" />
    <p className="exam-hint">Excluding CAPA removes CAPA subjects from both the marks obtained and the maximum possible marks (it is not the including-CAPA percentage minus CAPA). A student appears here only when every counted subject has been entered.</p>
    {report.classes.length > 1 && <ClassTable report={report} />}
  </div>;
}

// ───────────────────────── Grades ─────────────────────────

function GradesTab({ report }: { report: AnalysisReport }) {
  const [source, setSource] = useState("overall-incl");
  const breakdown: GenderBreakdown = source === "overall-incl" ? report.overall.includingCapa : source === "overall-excl" ? report.overall.excludingCapa : (report.subjects.find((s) => s.subjectId === source)?.stats ?? report.overall.includingCapa);
  const shown = breakdown.combined.gradeDistribution.map((g, i) => ({
    grade: g.grade, combined: g, boys: breakdown.boys.gradeDistribution[i]!, girls: breakdown.girls.gradeDistribution[i]!,
  }));
  const chart = shown.map((r) => ({ name: r.grade, Combined: round(r.combined.percent), Boys: round(r.boys.percent), Girls: round(r.girls.percent) }));
  return <div className="analysis-stack">
    <section className="surface analysis-section">
      <div className="section-head"><div><span className="eyebrow">GRADE DISTRIBUTION</span><h2>Grades A to U</h2></div>
        <select value={source} onChange={(e) => setSource(e.target.value)} aria-label="Grade distribution for" data-testid="select-grade-source">
          <option value="overall-incl">Overall (including CAPA)</option><option value="overall-excl">Overall (excluding CAPA)</option>
          {report.subjects.map((s) => <option key={s.subjectId} value={s.subjectId}>{s.subjectName}</option>)}</select></div>
      <p className="exam-hint">Percentages are of assessed students: {breakdown.combined.assessed} combined · {breakdown.boys.assessed} boys · {breakdown.girls.assessed} girls.</p>
      <GroupedChart data={chart} keys={["Combined", "Boys", "Girls"]} unit="%" />
      <div className="table-wrap"><table className="data-table" data-testid="table-grades"><thead><tr><th>Grade</th><th>Combined</th><th>Boys</th><th>Girls</th></tr></thead>
        <tbody>{shown.map((r) => <tr key={r.grade}><td><b>{r.grade}</b></td>
          {[r.combined, r.boys, r.girls].map((g, i) => <td key={i}>{g.count}<small className="table-muted"> · {pct(g.percent)}</small></td>)}</tr>)}</tbody></table></div>
    </section>
  </div>;
}

// ───────────────────────── Rankings ─────────────────────────

function RankingsTab({ schoolId, examinationId, scopeKey: key, report }: { schoolId: string; examinationId: string; scopeKey: string; report: AnalysisReport }) {
  const [subjectId, setSubjectId] = useState("");
  const ranking = useGetExaminationRankings();
  useEffect(() => {
    ranking.mutate({ schoolId, examinationId, data: { scope: parseScopeKey(key), subjectId: subjectId || null } });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [schoolId, examinationId, key, subjectId]);
  const data = ranking.data;
  const subjectMode = Boolean(subjectId);
  const rows = useMemo(() => data?.rows ?? [], [data]);
  return <section className="surface analysis-section" data-testid="rankings">
    <div className="section-head"><div><span className="eyebrow">RANKINGS</span><h2>{subjectMode ? "Subject ranking" : report.scope.level === "class" ? "Class ranking" : `${report.scope.label} ranking`}</h2></div>
      <select value={subjectId} onChange={(e) => setSubjectId(e.target.value)} aria-label="Ranking for" data-testid="select-ranking-subject">
        <option value="">Overall result</option>{report.subjects.map((s) => <option key={s.subjectId} value={s.subjectId}>{s.subjectName}</option>)}</select></div>
    <p className="exam-hint">Ranked by percentage, so subjects with different maximums compare fairly. Equal results share a rank and the next rank skips (1, 2, 2, 4).{!subjectMode && " Students whose overall result is incomplete are listed unranked with a provisional percentage."}</p>
    {ranking.isError ? <div className="academic-notice error" role="alert">{errorMessage(ranking.error, "The ranking could not be loaded.")}</div>
      : !data ? <div className="skeleton" style={{ minHeight: 120 }} />
      : <>
        <p className="exam-hint"><b>{data.rankedCount}</b> ranked · <b>{data.unrankedCount}</b> not ranked</p>
        <div className="table-wrap"><table className="data-table" data-testid="table-rankings"><thead><tr><th>Rank</th>{report.scope.level !== "class" && <th>Class rank</th>}<th>Student</th><th>Class</th>
          {subjectMode ? <><th>Marks</th><th>Percentage</th><th>Grade</th></> : <><th>Overall % (incl. CAPA)</th><th>Grade</th><th>Rank excl. CAPA</th><th>Overall % (excl. CAPA)</th></>}</tr></thead>
          <tbody>{rows.map((r) => <tr key={r.studentId} className={r.rank === null ? "rank-none" : ""} data-testid={`rank-row-${r.studentNumber}`}>
            <td><b>{r.rank ?? dash}</b></td>{report.scope.level !== "class" && <td>{r.classRank ?? dash}</td>}
            <td>{r.fullName}<br /><small className="table-muted">{r.studentNumber}</small></td><td>{r.classLabel}</td>
            {subjectMode ? <><td>{r.subjectMarks === null ? <span className="marks-chip muted">Pending</span> : `${num(r.subjectMarks)} / ${num(r.subjectMaximum)}`}</td><td>{pct(r.subjectPercentage)}</td><td>{r.subjectGrade ?? dash}</td></>
              : <><td>{r.overallIncludingCapa?.complete ? pct(r.overallIncludingCapa.percentage) : <span className="marks-chip warn" title="Not final">Provisional {pct(r.overallIncludingCapa?.provisionalPercentage)} · {r.overallIncludingCapa?.pendingSubjects} pending</span>}</td>
                <td>{r.overallIncludingCapa?.grade ?? dash}</td><td>{r.rankExcludingCapa ?? dash}</td>
                <td>{r.overallExcludingCapa?.complete ? pct(r.overallExcludingCapa.percentage) : <span className="marks-chip warn">Provisional {pct(r.overallExcludingCapa?.provisionalPercentage)}</span>}</td></>}
          </tr>)}</tbody></table></div></>}
  </section>;
}

// ───────────────────────── Alerts ─────────────────────────

function AlertsTab({ schoolId, examinationId, canManage }: { schoolId: string; examinationId: string; canManage: boolean }) {
  const alerts = useGetPerformanceAlerts(schoolId, examinationId, { query: { queryKey: getGetPerformanceAlertsQueryKey(schoolId, examinationId) } });
  const levelWord: Record<string, string> = { class: "class", standard: "standard", department: "department", school: "school" };
  return <section className="surface analysis-section" data-testid="alerts">
    <div className="section-head"><div><span className="eyebrow">PERFORMANCE ALERTS</span><h2>Where results meet your alert conditions</h2></div></div>
    {alerts.isLoading ? <div className="skeleton" style={{ minHeight: 100 }} />
      : alerts.isError || !alerts.data ? <div className="academic-notice error" role="alert">{errorMessage(alerts.error, "Alerts could not be loaded.")}</div>
      : alerts.data.rulesEvaluated === 0 ? <p className="exam-hint" data-testid="text-no-rules">No alert rules are active. {canManage ? "Define thresholds in the Settings tab to be alerted about unusually low performance." : "A Super Teacher can define alert thresholds."}</p>
      : alerts.data.alerts.length === 0 ? <p className="exam-hint" data-testid="text-no-alerts">No alerts: nothing meets the {alerts.data.rulesEvaluated} active rule{alerts.data.rulesEvaluated === 1 ? "" : "s"}.</p>
      : <div className="analysis-alerts">{alerts.data.alerts.map((a, i) => <article key={i} className={`analysis-alert alert-${a.severity}`} data-testid="alert-item">
          <AlertTriangle size={16} /><div><b>{a.targetLabel}{a.subjectName ? ` · ${a.subjectName}` : ""}</b>
            <p>{metricLabel(a.metric)} is <b>{a.value.toFixed(1)}%</b>, {a.direction} the {a.threshold}% threshold ({a.ruleName}, {levelWord[a.level]} level, {a.assessed} assessed).</p></div>
          <span className="exam-phase">{a.severity}</span></article>)}</div>}
  </section>;
}

export function metricLabel(metric: string): string {
  return ({
    subject_average: "Subject average", subject_ab_percent: "AB%", subject_abc_percent: "ABC%", subject_deu_percent: "DEU%",
    overall_average: "Overall average (incl. CAPA)", overall_average_excluding_capa: "Overall average (excl. CAPA)",
  } as Record<string, string>)[metric] ?? metric;
}
