import { useState } from "react";
import { Link } from "wouter";
import {
  getListAnalysisScopesQueryKey,
  useCompareExaminations,
  useListAnalysisScopes,
  useListExaminations,
} from "@workspace/api-client-react";
import type { CurrentUser, Delta, ExaminationComparison } from "@workspace/api-client-react";
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { AlertTriangle, ArrowLeft, GitCompareArrows } from "lucide-react";
import { dash, num, parseScopeKey, pct, scopeKey, signed } from "./analysisFormat";
import { errorMessage } from "./examinationUi";
import { useSchoolScope } from "./schoolScope";

const trend = (change: number | null) => (change === null ? "" : change > 0.05 ? "delta-up" : change < -0.05 ? "delta-down" : "delta-flat");
const DeltaCells = ({ d }: { d: Delta }) => <><td>{pct(d.base)}</td><td>{pct(d.other)}</td><td className={`delta ${trend(d.change)}`}>{signed(d.change)}</td></>;

export default function ExaminationComparisonPage({ current }: { current: CurrentUser }) {
  const scope = useSchoolScope(current);
  const back = <Link href="/analysis" className="quiet-link" data-testid="link-back-analysis"><ArrowLeft size={15} /> Analysis</Link>;
  if (!scope.schoolId) return <div className="analysis-page">{back}<div className="student-empty"><GitCompareArrows size={24} /><h2>Choose a school</h2></div></div>;
  return <Comparison schoolId={scope.schoolId} back={back} />;
}

function Comparison({ schoolId, back }: { schoolId: string; back: React.ReactNode }) {
  const exams = useListExaminations(schoolId);
  const options = exams.data ?? [];
  const [baseId, setBaseId] = useState("");
  const [otherId, setOtherId] = useState("");
  const [key, setKey] = useState("school:");
  const base = baseId || options[1]?.id || options[0]?.id || "";
  const other = otherId || options[0]?.id || "";
  const scopes = useListAnalysisScopes(schoolId, other, { query: { queryKey: getListAnalysisScopesQueryKey(schoolId, other), enabled: Boolean(other) } });
  const compare = useCompareExaminations();
  const result = compare.data;
  const run = () => compare.mutate({ schoolId, data: { baseExaminationId: base, otherExaminationId: other, scope: parseScopeKey(key) } });
  const label = (e: (typeof options)[number]) => `${e.academicYearName} · ${e.name}`;
  return <div className="analysis-page" data-testid="comparison-page">
    {back}
    <div className="page-heading"><div><div className="eyebrow">ACADEMIC ANALYSIS</div><h1>Compare examinations</h1>
      <p>For example 2025 End-of-Year with 2026 End-of-Year. Only equivalent subjects are compared, and any differences are shown.</p></div></div>
    <section className="surface analysis-controls">
      <label>First (earlier) examination<select value={base} onChange={(e) => setBaseId(e.target.value)} data-testid="select-compare-base">{options.map((e) => <option key={e.id} value={e.id}>{label(e)}</option>)}</select></label>
      <label>Second (later) examination<select value={other} onChange={(e) => setOtherId(e.target.value)} data-testid="select-compare-other">{options.map((e) => <option key={e.id} value={e.id}>{label(e)}</option>)}</select></label>
      <label>Compare for<select value={key} onChange={(e) => setKey(e.target.value)} data-testid="select-compare-scope">{(scopes.data?.scopes ?? [{ level: "school" as const, id: null, label: "Whole school" }]).map((s) => <option key={scopeKey(s)} value={scopeKey(s)}>{s.label}</option>)}</select></label>
      <button className="button-primary" onClick={run} disabled={!base || !other || base === other || compare.isPending} data-testid="button-run-compare">{compare.isPending ? "Comparing…" : "Compare"}</button>
    </section>
    {base === other && base && <div className="academic-notice" role="status">Choose two different examinations.</div>}
    {compare.isError && <div className="academic-notice error" role="alert" data-testid="error-compare">{errorMessage(compare.error, "The examinations could not be compared.")}</div>}
    {result && <Result result={result} />}
  </div>;
}

function Result({ result }: { result: ExaminationComparison }) {
  const grades = result.gradeDistribution.map((g) => ({ name: g.grade, [result.base.academicYearName + " " + result.base.name]: Math.round((g.basePercent ?? 0) * 10) / 10, [result.other.academicYearName + " " + result.other.name]: Math.round((g.otherPercent ?? 0) * 10) / 10 }));
  const keys = [`${result.base.academicYearName} ${result.base.name}`, `${result.other.academicYearName} ${result.other.name}`];
  return <div className="analysis-stack" data-testid="comparison-result">
    <section className="surface analysis-section">
      <div className="section-head"><div><span className="eyebrow">{result.scope.label.toUpperCase()}</span><h2>{result.base.name} ({result.base.academicYearName}) → {result.other.name} ({result.other.academicYearName})</h2></div>
        <span className={`exam-phase ${result.overallComparable ? "exam-phase-open" : "exam-phase-draft"}`} data-testid="badge-comparable">{result.overallComparable ? "Overall like-for-like" : "Overall not like-for-like"}</span></div>
      <p className="exam-hint">Participating students: <b>{result.participation.baseStudents}</b> vs <b>{result.participation.otherStudents}</b> · with a complete overall result: <b>{result.participation.baseOverallAssessed}</b> vs <b>{result.participation.otherOverallAssessed}</b>. Changes are in percentage points (second minus first).</p>
      {result.warnings.length > 0 && <ul className="analysis-notes" data-testid="comparison-warnings">{result.warnings.map((w, i) => <li key={i} className="note-warn"><AlertTriangle size={12} /> {w}</li>)}</ul>}
    </section>
    <section className="surface analysis-section"><div className="section-head"><div><span className="eyebrow">OVERALL</span><h2>Overall averages</h2></div></div>
      <div className="table-wrap"><table className="data-table" data-testid="table-compare-overall"><thead><tr><th>Measure</th><th>First</th><th>Second</th><th>Change</th></tr></thead><tbody>
        {([["Overall including CAPA", result.overall.includingCapa], ["Overall excluding CAPA", result.overall.excludingCapa], ["Boys including CAPA", result.overall.boysIncludingCapa], ["Girls including CAPA", result.overall.girlsIncludingCapa], ["Boys excluding CAPA", result.overall.boysExcludingCapa], ["Girls excluding CAPA", result.overall.girlsExcludingCapa]] as Array<[string, Delta]>).map(([name, d]) => <tr key={name}><td>{name}</td><DeltaCells d={d} /></tr>)}</tbody></table></div></section>
    <section className="surface analysis-section"><div className="section-head"><div><span className="eyebrow">SUBJECTS</span><h2>Subject averages</h2></div></div>
      <div className="table-wrap"><table className="data-table analysis-table" data-testid="table-compare-subjects"><thead><tr><th>Subject</th><th>Maximum</th><th>Assessed</th><th>Average: first</th><th>second</th><th>Change</th><th>AB% change</th><th>ABC% change</th><th>DEU% change</th><th>Boys change</th><th>Girls change</th></tr></thead><tbody>
        {result.subjects.map((s) => <tr key={s.subjectId} data-testid={`compare-subject-${s.subjectName}`}>
          <td><b>{s.subjectName}</b>{s.capaDiffers && <small className="note-warn"> CAPA differs</small>}</td>
          <td className={s.maximumsDiffer ? "note-warn" : ""}>{s.maximumsDiffer ? `${s.baseMaximums.join("/")} → ${s.otherMaximums.join("/")}` : s.otherMaximums.join("/")}</td>
          <td>{s.baseAssessed} → {s.otherAssessed}</td><DeltaCells d={s.average} />
          <td className={`delta ${trend(s.abPercent.change)}`}>{signed(s.abPercent.change)}</td><td className={`delta ${trend(s.abcPercent.change)}`}>{signed(s.abcPercent.change)}</td><td className={`delta ${trend(s.deuPercent.change === null ? null : -s.deuPercent.change)}`}>{signed(s.deuPercent.change)}</td>
          <td className={`delta ${trend(s.boysAverage.change)}`}>{signed(s.boysAverage.change)} <small className="table-muted">({s.boysAssessed.base}→{s.boysAssessed.other})</small></td>
          <td className={`delta ${trend(s.girlsAverage.change)}`}>{signed(s.girlsAverage.change)} <small className="table-muted">({s.girlsAssessed.base}→{s.girlsAssessed.other})</small></td></tr>)}</tbody></table></div>
      {(result.onlyInBase.length > 0 || result.onlyInOther.length > 0) && <p className="exam-hint">Not compared: {[...result.onlyInBase.map((n) => `${n} (first only)`), ...result.onlyInOther.map((n) => `${n} (second only)`)].join(", ")}.</p>}
    </section>
    <section className="surface analysis-section"><div className="section-head"><div><span className="eyebrow">GRADES</span><h2>Overall grade distribution</h2></div></div>
      <div className="analysis-chart" role="img" aria-label="Grade distribution comparison"><ResponsiveContainer width="100%" height={260}><BarChart data={grades} margin={{ top: 8, right: 12, left: -8, bottom: 4 }}><CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey="name" tick={{ fontSize: 11 }} /><YAxis tick={{ fontSize: 11 }} unit="%" /><Tooltip /><Legend />
        <Bar dataKey={keys[0]!} fill="#8a8f98" radius={[3, 3, 0, 0]} /><Bar dataKey={keys[1]!} fill="#245f50" radius={[3, 3, 0, 0]} /></BarChart></ResponsiveContainer></div>
      {!result.gradeScalesMatch && <p className="exam-hint note-warn"><AlertTriangle size={12} /> The grade boundaries differ between these examinations.</p>}
    </section>
    <section className="surface analysis-section"><div className="section-head"><div><span className="eyebrow">CLASSES</span><h2>Class performance</h2></div></div>
      <div className="table-wrap"><table className="data-table" data-testid="table-compare-classes"><thead><tr><th>Class</th><th>Students</th><th>Overall (incl. CAPA): first</th><th>second</th><th>Change</th><th>Overall (excl. CAPA) change</th></tr></thead><tbody>
        {result.classes.map((c) => <tr key={c.classId}><td><b>{c.label}</b></td><td>{c.baseStudents} → {c.otherStudents}</td><DeltaCells d={c.including} /><td className={`delta ${trend(c.excluding.change)}`}>{signed(c.excluding.change)}</td></tr>)}</tbody></table></div></section>
    <p className="exam-hint">{dash} means there is no assessed result to compare. Blank marks are never treated as zero in either examination.</p>
  </div>;
}
