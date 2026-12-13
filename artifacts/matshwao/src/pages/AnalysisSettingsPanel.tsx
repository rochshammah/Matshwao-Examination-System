import { useEffect, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  getGetAcademicConfigurationQueryKey,
  getGetAnalysisSettingsQueryKey,
  getListAlertRulesQueryKey,
  useCreateAlertRule,
  useDeleteAlertRule,
  useGetAcademicConfiguration,
  useGetAnalysisSettings,
  useListAlertRules,
  useSaveAnalysisSettings,
  useUpdateAlertRule,
} from "@workspace/api-client-react";
import type { AlertMetric, AlertRule, AlertRuleInput } from "@workspace/api-client-react";
import { Check, Trash2 } from "lucide-react";
import { errorMessage } from "./examinationUi";
import { LEVEL_LABEL } from "./analysisFormat";
import { metricLabel } from "./AnalysisPage";

// The 21 grade codes the system supports.
const GRADES = "ABCDEFGHIJKLMNOPQRSTU".split("");
const METRICS: AlertMetric[] = ["subject_average", "subject_ab_percent", "subject_abc_percent", "subject_deu_percent", "overall_average", "overall_average_excluding_capa"];
const LEVELS = ["class", "standard", "department", "school"] as const;

export default function AnalysisSettingsPanel({ schoolId }: { schoolId: string }) {
  return <div className="analysis-stack"><GradeGroupsEditor schoolId={schoolId} /><AlertRulesManager schoolId={schoolId} /></div>;
}

function GradeGroupsEditor({ schoolId }: { schoolId: string }) {
  const cache = useQueryClient();
  const settings = useGetAnalysisSettings(schoolId, { query: { queryKey: getGetAnalysisSettingsQueryKey(schoolId) } });
  const save = useSaveAnalysisSettings();
  const [groups, setGroups] = useState<{ ab: string[]; abc: string[]; deu: string[] }>({ ab: [], abc: [], deu: [] });
  const [saved, setSaved] = useState(false);
  useEffect(() => { if (settings.data) setGroups({ ab: settings.data.ab, abc: settings.data.abc, deu: settings.data.deu }); }, [settings.data]);
  const toggle = (key: "ab" | "abc" | "deu", grade: string) => {
    setSaved(false);
    setGroups((old) => ({ ...old, [key]: old[key].includes(grade) ? old[key].filter((g) => g !== grade) : [...old[key], grade].sort() }));
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    save.mutate({ schoolId, data: groups }, { onSuccess: () => { setSaved(true); cache.invalidateQueries({ queryKey: getGetAnalysisSettingsQueryKey(schoolId) }); } });
  };
  return <section className="surface analysis-section" data-testid="settings-grade-groups">
    <div className="section-head"><div><span className="eyebrow">REPORTING DEFINITIONS</span><h2>AB, ABC and DEU</h2></div>{settings.data?.isDefault && <span className="quiet-count">Using the initial definitions</span>}</div>
    <p className="exam-hint">Choose which grades make up each band to match your school's reporting conventions. Percentages are always of assessed students. This changes how bands are reported, not any grade or mark.</p>
    <form onSubmit={submit} className="form-stack">
      {(["ab", "abc", "deu"] as const).map((key) => <fieldset key={key} className="exam-classes"><legend>{key.toUpperCase()}</legend>
        <div className="exam-class-picks">{GRADES.map((g) => <label key={g} className="exam-class-choice"><input type="checkbox" checked={groups[key].includes(g)} onChange={() => toggle(key, g)} data-testid={`check-${key}-${g}`} /> {g}</label>)}</div></fieldset>)}
      {save.isError && <div className="academic-notice error" role="alert" data-testid="error-grade-groups">{errorMessage(save.error, "The definitions could not be saved.")}</div>}
      {saved && <div className="success-notice" role="status" data-testid="status-grade-groups-saved"><Check size={15} /><span>Definitions saved.</span></div>}
      <div className="form-actions"><button className="button-primary" disabled={save.isPending} data-testid="button-save-grade-groups">{save.isPending ? "Saving…" : "Save definitions"}</button></div>
    </form>
  </section>;
}

const blank = (): AlertRuleInput => ({ name: "", metric: "subject_average", direction: "below", threshold: 50, level: "class", subjectId: null, minimumAssessed: 5, severity: "warning", isActive: true });

function AlertRulesManager({ schoolId }: { schoolId: string }) {
  const cache = useQueryClient();
  const rules = useListAlertRules(schoolId, { query: { queryKey: getListAlertRulesQueryKey(schoolId) } });
  const config = useGetAcademicConfiguration(schoolId, { query: { queryKey: getGetAcademicConfigurationQueryKey(schoolId) } });
  const create = useCreateAlertRule();
  const update = useUpdateAlertRule();
  const remove = useDeleteAlertRule();
  const [form, setForm] = useState<AlertRuleInput>(blank());
  const subjects = (config.data?.subjects ?? []).filter((s) => s.isActive);
  const overallMetric = form.metric === "overall_average" || form.metric === "overall_average_excluding_capa";
  const refresh = () => {
    cache.invalidateQueries({ queryKey: getListAlertRulesQueryKey(schoolId) });
    // Alerts for every examination depend on the rules, so refresh them all.
    cache.invalidateQueries({ predicate: (query) => String(query.queryKey[0]).includes("/performance-alerts") });
  };
  const error = create.error ?? update.error ?? remove.error;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    create.mutate({ schoolId, data: { ...form, name: form.name.trim(), subjectId: overallMetric ? null : form.subjectId } }, { onSuccess: () => { setForm(blank()); refresh(); } });
  };
  const describe = (r: AlertRule) => `${metricLabel(r.metric)} ${r.direction} ${r.threshold}% · ${LEVEL_LABEL[r.level]} level${r.subjectId ? ` · ${subjects.find((s) => s.id === r.subjectId)?.name ?? "one subject"}` : r.metric.startsWith("subject") ? " · all subjects" : ""} · min ${r.minimumAssessed} assessed`;
  return <section className="surface analysis-section" data-testid="settings-alert-rules">
    <div className="section-head"><div><span className="eyebrow">PERFORMANCE ALERTS</span><h2>Alert thresholds</h2></div><span className="quiet-count">No thresholds are built in: you choose them</span></div>
    {rules.isLoading ? <div className="skeleton" style={{ minHeight: 60 }} /> : (rules.data ?? []).length === 0 ? <p className="exam-hint" data-testid="text-no-rules-defined">No alert rules yet.</p>
      : <div className="table-wrap"><table className="data-table"><thead><tr><th>Rule</th><th>Condition</th><th>Severity</th><th>Active</th><th /></tr></thead>
        <tbody>{(rules.data ?? []).map((r) => <tr key={r.id} data-testid={`rule-${r.name}`}><td><b>{r.name}</b></td><td>{describe(r)}</td><td>{r.severity}</td>
          <td><input type="checkbox" checked={r.isActive} aria-label={`${r.name} active`} onChange={(e) => update.mutate({ schoolId, ruleId: r.id, data: { name: r.name, metric: r.metric, direction: r.direction, threshold: r.threshold, level: r.level, subjectId: r.subjectId, minimumAssessed: r.minimumAssessed, severity: r.severity, isActive: e.target.checked } }, { onSuccess: refresh })} /></td>
          <td><button className="icon-button" aria-label={`Delete ${r.name}`} onClick={() => { if (window.confirm(`Delete the rule “${r.name}”?`)) remove.mutate({ schoolId, ruleId: r.id }, { onSuccess: refresh }); }} data-testid={`button-delete-rule-${r.name}`}><Trash2 size={14} /></button></td></tr>)}</tbody></table></div>}
    {error && <div className="academic-notice error" role="alert" data-testid="error-alert-rule">{errorMessage(error, "The rule could not be saved.")}</div>}
    <form onSubmit={submit} className="form-stack alert-rule-form">
      <b>New alert rule</b>
      <label>Name<input required minLength={2} maxLength={120} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Low Mathematics average" data-testid="input-rule-name" /></label>
      <div className="exam-form-row">
        <label>Measure<select value={form.metric} onChange={(e) => setForm({ ...form, metric: e.target.value as AlertMetric })} data-testid="select-rule-metric">{METRICS.map((m) => <option key={m} value={m}>{metricLabel(m)}</option>)}</select></label>
        <label>Alert when it is<select value={form.direction} onChange={(e) => setForm({ ...form, direction: e.target.value as "below" | "above" })} data-testid="select-rule-direction"><option value="below">below</option><option value="above">above</option></select></label>
      </div>
      <div className="exam-form-row">
        <label>Threshold (%)<input type="number" min={0} max={100} step={0.5} required value={form.threshold} onChange={(e) => setForm({ ...form, threshold: Number(e.target.value) })} data-testid="input-rule-threshold" /></label>
        <label>Check at<select value={form.level} onChange={(e) => setForm({ ...form, level: e.target.value as typeof LEVELS[number] })} data-testid="select-rule-level">{LEVELS.map((l) => <option key={l} value={l}>{LEVEL_LABEL[l]} level</option>)}</select></label>
      </div>
      <div className="exam-form-row">
        <label>Subject<select value={overallMetric ? "" : (form.subjectId ?? "")} disabled={overallMetric} onChange={(e) => setForm({ ...form, subjectId: e.target.value || null })} data-testid="select-rule-subject"><option value="">All subjects</option>{subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
        <label>Minimum assessed students<input type="number" min={1} step={1} required value={form.minimumAssessed} onChange={(e) => setForm({ ...form, minimumAssessed: Number(e.target.value) })} data-testid="input-rule-minimum" /></label>
      </div>
      <label>Severity<select value={form.severity} onChange={(e) => setForm({ ...form, severity: e.target.value as "warning" | "critical" })} data-testid="select-rule-severity"><option value="warning">Warning</option><option value="critical">Critical</option></select></label>
      <div className="form-actions"><button className="button-primary" disabled={create.isPending || form.name.trim().length < 2} data-testid="button-create-rule">{create.isPending ? "Saving…" : "Add rule"}</button></div>
    </form>
  </section>;
}
