import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { Link } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import {
  getGetAcademicConfigurationQueryKey,
  getGetExaminationMonitoringQueryKey,
  getGetExaminationQueryKey,
  getGetNotificationsQueryKey,
  getGetSchoolsQueryKey,
  getGetUsersQueryKey,
  getListExaminationsQueryKey,
  useAllocateExaminationTeacher,
  useChangeExaminationAllocation,
  useCreateExamination,
  useExtendExaminationDeadline,
  useGetAcademicConfiguration,
  useGetExamination,
  useGetExaminationMonitoring,
  useGetSchools,
  useGetUsers,
  useRemoveExaminationAllocation,
  useReopenExamination,
  useSetExaminationResultsVisibility,
  useSetExaminationStatus,
  useUpdateExamination,
} from "@workspace/api-client-react";
import type {
  CurrentUser,
  Examination,
  ExaminationClass,
  ExaminationDetail,
  ExaminationPhase,
} from "@workspace/api-client-react";
import {
  ArrowLeft, ArrowRight, CalendarClock, Check, Eye, EyeOff, LockKeyhole, Pencil,
  Plus, RotateCcw, ShieldCheck, Trash2, UserRoundCog, X,
} from "lucide-react";

type Props = { current: CurrentUser; examinationId?: string };

const PHASE_LABEL: Record<ExaminationPhase, string> = {
  draft: "Draft",
  upcoming: "Upcoming",
  open: "Mark entry open",
  closed: "Mark entry closed",
  archived: "Archived",
};

function errorMessage(error: unknown, fallback: string): string {
  const data = (error as { data?: { error?: string } } | null)?.data;
  return data?.error ?? fallback;
}

function formatWhen(value: string | null, timeZone: string): string {
  if (!value) return "Not set";
  return new Intl.DateTimeFormat("en-GB", { timeZone, dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}

/** ISO instant -> `YYYY-MM-DDTHH:mm` wall-clock in the school's zone, for datetime-local inputs. */
function toLocalInput(value: string | null, timeZone: string): string {
  if (!value) return "";
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
  }).formatToParts(new Date(value));
  const p = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return `${p("year")}-${p("month")}-${p("day")}T${p("hour")}:${p("minute")}`;
}

function PhaseBadge({ phase }: { phase: ExaminationPhase }) {
  return <span className={`exam-phase exam-phase-${phase}`} data-testid={`badge-phase-${phase}`}>{phase === "open" && <i />}{PHASE_LABEL[phase]}</span>;
}

function ProgressBar({ entered, expected, percent }: { entered: number; expected: number; percent: number | null }) {
  if (expected === 0) return <span className="table-muted">No enrolled students yet</span>;
  return <div className="exam-progress" title={`${entered} of ${expected} marks entered`}><div><span style={{ width: `${percent ?? 0}%` }} /></div><small>{entered === 0 ? "No marks entered yet" : `${entered} / ${expected} · ${percent}%`}</small></div>;
}

function Modal({ title, subtitle, onClose, children }: { title: string; subtitle: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}><section className="modal-card" role="dialog" aria-modal="true" aria-label={title}><div className="modal-top"><div><span className="eyebrow">EXAMINATIONS</span><h2>{title}</h2><p>{subtitle}</p></div><button className="icon-button" onClick={onClose} aria-label="Close dialog" data-testid="button-close-dialog"><X size={17} /></button></div>{children}</section></div>;
}

function useSchoolScope(current: CurrentUser) {
  const admin = current.platformRole === "platform_admin";
  const schools = useGetSchools({ status: "active" }, { query: { queryKey: getGetSchoolsQueryKey({ status: "active" }), enabled: admin } });
  const [selected, setSelected] = useState("");
  const memberships = current.memberships;
  const preferred = memberships.find((m) => m.role === "super_teacher")?.schoolId ?? memberships[0]?.schoolId ?? "";
  const options = admin ? (schools.data ?? []).map((s) => ({ id: s.id, name: s.name })) : memberships.map((m) => ({ id: m.schoolId, name: m.schoolName }));
  const schoolId = options.some((o) => o.id === selected) ? selected : admin ? "" : preferred;
  const role = admin ? "super_teacher" : memberships.find((m) => m.schoolId === schoolId)?.role;
  return { schoolId, setSelected, options, canManage: admin || role === "super_teacher", role, loading: admin && schools.isLoading };
}

export default function ExaminationsPage({ current, examinationId }: Props) {
  const scope = useSchoolScope(current);
  const picker = scope.options.length > 1 || current.platformRole === "platform_admin"
    ? <label className="academic-school-picker"><span>School workspace</span><select value={scope.schoolId} onChange={(e) => scope.setSelected(e.target.value)} data-testid="select-exam-school"><option value="">Select a school</option>{scope.options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></label>
    : null;
  if (!scope.schoolId) {
    return <div className="exam-page"><Heading title="Examinations" subtitle="Examination sessions, mark-entry windows and teacher allocations." />{picker}{!scope.loading && <div className="student-empty"><CalendarClock size={24} /><h2>{scope.options.length ? "Choose a school to begin" : "No school workspace yet"}</h2><p>Examinations belong to one school.</p></div>}</div>;
  }
  return examinationId
    ? <ExaminationDetailView schoolId={scope.schoolId} examinationId={examinationId} canManage={scope.canManage} picker={picker} />
    : <ExaminationListView schoolId={scope.schoolId} canManage={scope.canManage} isTeacher={scope.role === "teacher"} picker={picker} />;
}

function Heading({ title, subtitle, action }: { title: string; subtitle: string; action?: ReactNode }) {
  return <div className="page-heading"><div><div className="eyebrow">EXAMINATIONS</div><h1>{title}</h1><p>{subtitle}</p></div>{action && <div className="heading-action">{action}</div>}</div>;
}

function useInvalidateExaminations(schoolId: string) {
  const cache = useQueryClient();
  return (examinationId?: string) => {
    cache.invalidateQueries({ queryKey: getGetExaminationMonitoringQueryKey(schoolId) });
    cache.invalidateQueries({ queryKey: getListExaminationsQueryKey(schoolId) });
    if (examinationId) cache.invalidateQueries({ queryKey: getGetExaminationQueryKey(schoolId, examinationId) });
    cache.invalidateQueries({ queryKey: getGetNotificationsQueryKey() });
  };
}

// ───────────────────────── Monitoring dashboard ─────────────────────────

function ExaminationListView({ schoolId, canManage, isTeacher, picker }: { schoolId: string; canManage: boolean; isTeacher: boolean; picker: ReactNode }) {
  const monitoring = useGetExaminationMonitoring(schoolId, { query: { queryKey: getGetExaminationMonitoringQueryKey(schoolId), refetchInterval: 60_000 } });
  const [year, setYear] = useState("");
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const data = monitoring.data;
  const years = useMemo(() => {
    const all = data ? [...data.active, ...data.upcoming, ...data.closed, ...data.drafts] : [];
    return [...new Map(all.map((e) => [e.academicYearId, e.academicYearName])).entries()];
  }, [data]);
  const keep = (list: Examination[]) => (year ? list.filter((e) => e.academicYearId === year) : list);
  const groups: Array<{ key: string; title: string; hint: string; items: Examination[] }> = data ? [
    { key: "active", title: "Active", hint: "Mark entry is open now", items: keep(data.active) },
    { key: "upcoming", title: "Upcoming", hint: "Mark entry has not opened yet", items: keep(data.upcoming) },
    { key: "closed", title: "Closed", hint: "Teacher mark entry is locked", items: keep(data.closed) },
    ...(canManage ? [{ key: "drafts", title: "Drafts", hint: "Being prepared; teachers cannot enter marks", items: keep(data.drafts) }] : []),
  ] : [];
  return <div className="exam-page">
    <Heading title={isTeacher ? "My examinations" : "Examination monitoring"} subtitle={isTeacher ? "Examinations you are allocated to, and when you can enter marks." : "Mark-entry windows, allocated teachers and progress across the school."} action={canManage ? <button className="button-primary" onClick={() => setOpen(true)} data-testid="button-new-examination"><Plus size={16} /> New examination</button> : undefined} />
    {picker}
    {notice && <div className="success-notice" role="status" data-testid="status-exam-success"><Check size={15} /><span>{notice}</span><button onClick={() => setNotice("")} aria-label="Dismiss"><X size={14} /></button></div>}
    {monitoring.isLoading ? <div className="exam-grid">{[0, 1, 2].map((i) => <div className="surface exam-card skeleton" key={i} style={{ minHeight: 150 }} />)}</div>
      : monitoring.isError || !data ? <div className="error-notice" role="alert"><span>We could not load examinations.</span><button onClick={() => monitoring.refetch()} data-testid="button-retry-exams">Try again</button></div>
      : <>
        <div className="exam-summary">
          <div className="surface"><b data-testid="count-active">{keep(data.active).length}</b><span>Active</span></div>
          <div className="surface"><b data-testid="count-upcoming">{keep(data.upcoming).length}</b><span>Upcoming</span></div>
          <div className="surface"><b data-testid="count-closed">{keep(data.closed).length}</b><span>Closed</span></div>
          <div className="surface exam-tz"><b>{data.timezone}</b><span>All times shown in school time</span></div>
        </div>
        {years.length > 1 && <label className="academic-school-picker"><span>Academic year</span><select value={year} onChange={(e) => setYear(e.target.value)} data-testid="select-exam-year"><option value="">All years</option>{years.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>}
        {groups.every((g) => g.items.length === 0) ? <div className="student-empty"><CalendarClock size={24} /><h2>{isTeacher ? "No examinations allocated to you" : "No examinations yet"}</h2><p>{isTeacher ? "When a Super Teacher allocates you to a class for an examination, it will appear here." : "Create an examination, choose its classes, then allocate teachers."}</p></div>
          : groups.filter((g) => g.items.length > 0).map((group) => <section key={group.key} className="exam-group" data-testid={`group-${group.key}`}><div className="section-head"><div><span className="eyebrow">{group.title.toUpperCase()}</span><h2>{group.title} <small>{group.items.length}</small></h2></div><span className="quiet-count">{group.hint}</span></div><div className="exam-grid">{group.items.map((exam) => <ExamCard key={exam.id} exam={exam} />)}</div></section>)}
      </>}
    {open && <ExamFormDialog schoolId={schoolId} onClose={() => setOpen(false)} onSaved={(name) => { setNotice(`${name} created as a draft. Allocate teachers, then activate it.`); setOpen(false); }} />}
  </div>;
}

function ExamCard({ exam }: { exam: Examination }) {
  const unallocated = exam.classes.filter((c) => !c.teacherUserId).length;
  return <Link href={`/examinations/${exam.id}`} className="surface exam-card" data-testid={`card-exam-${exam.id}`}>
    <div className="exam-card-top"><PhaseBadge phase={exam.phase} />{exam.resultsPublished && <span className="exam-published"><Eye size={12} /> Results published</span>}</div>
    <h3>{exam.name}</h3>
    <p className="table-muted">{exam.academicYearName}{exam.description ? ` · ${exam.description}` : ""}</p>
    <dl className="exam-dates"><div><dt>Mark entry opens</dt><dd>{formatWhen(exam.markEntryOpensAt, exam.timezone)}</dd></div><div><dt>Mark entry closes</dt><dd>{formatWhen(exam.markEntryClosesAt, exam.timezone)}</dd></div></dl>
    <div className="exam-chips">{exam.classes.map((c) => <span key={c.classId} className={`exam-chip ${c.teacherUserId ? "" : "exam-chip-warn"}`} title={c.teacherName ?? "No teacher allocated"}>{c.label}</span>)}</div>
    <div className="exam-card-foot"><span>{exam.allocatedTeachers.length ? exam.allocatedTeachers.map((t) => t.fullName).join(", ") : "No teachers allocated"}{unallocated > 0 && exam.allocatedTeachers.length > 0 ? ` · ${unallocated} class${unallocated === 1 ? "" : "es"} unallocated` : ""}</span><ArrowRight size={15} /></div>
    <ProgressBar {...exam.progress} />
  </Link>;
}

// ───────────────────────── Create / edit ─────────────────────────

function ExamFormDialog({ schoolId, exam, onClose, onSaved }: { schoolId: string; exam?: Examination; onClose: () => void; onSaved: (name: string) => void }) {
  const invalidate = useInvalidateExaminations(schoolId);
  const config = useGetAcademicConfiguration(schoolId, { query: { queryKey: getGetAcademicConfigurationQueryKey(schoolId) } });
  const create = useCreateExamination();
  const update = useUpdateExamination();
  const tz = exam?.timezone ?? "Africa/Gaborone";
  const draft = !exam || exam.status === "draft";
  const windowEditable = !exam || exam.phase === "draft" || exam.phase === "upcoming";
  const years = config.data?.academicYears ?? [];
  const [name, setName] = useState(exam?.name ?? "");
  const [description, setDescription] = useState(exam?.description ?? "");
  const [yearId, setYearId] = useState(exam?.academicYearId ?? "");
  const [opens, setOpens] = useState(toLocalInput(exam?.markEntryOpensAt ?? null, tz));
  const [closes, setCloses] = useState(toLocalInput(exam?.markEntryClosesAt ?? null, tz));
  const [reminder, setReminder] = useState(String(exam?.settings.deadlineReminderHours ?? 48));
  const [classIds, setClassIds] = useState<string[]>(exam?.classes.map((c) => c.classId) ?? []);
  const effectiveYear = yearId || years.find((y) => y.status === "active")?.id || years[0]?.id || "";
  const pending = create.isPending || update.isPending;
  const error = create.error ?? update.error;
  const toggle = (id: string) => setClassIds((old) => (old.includes(id) ? old.filter((x) => x !== id) : [...old, id]));
  function submit(event: FormEvent) {
    event.preventDefault();
    const settings = { deadlineReminderHours: Number(reminder) };
    if (exam) {
      update.mutate({ schoolId, examinationId: exam.id, data: {
        name: name.trim(), description: description.trim() || null, settings,
        ...(windowEditable ? { markEntryOpensAt: opens, markEntryClosesAt: closes } : {}),
        ...(draft ? { classIds } : {}),
      } }, { onSuccess: () => { invalidate(exam.id); onSaved(name.trim()); } });
    } else {
      create.mutate({ schoolId, data: {
        academicYearId: effectiveYear, name: name.trim(), description: description.trim() || null,
        markEntryOpensAt: opens, markEntryClosesAt: closes, classIds, settings,
      } }, { onSuccess: () => { invalidate(); onSaved(name.trim()); } });
    }
  }
  return <Modal title={exam ? "Edit examination" : "New examination"} subtitle="Mark-entry dates control when teachers can enter marks. They are not the dates students write." onClose={onClose}>
    <form className="form-stack" onSubmit={submit}>
      <label>Examination name<input required minLength={2} maxLength={160} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. 2026 Mid-Year Examination" data-testid="input-exam-name" /></label>
      {!exam && <label>Academic year<select required value={effectiveYear} onChange={(e) => setYearId(e.target.value)} data-testid="select-exam-form-year">{years.map((y) => <option key={y.id} value={y.id}>{y.name}</option>)}</select></label>}
      <label>Description <small>(optional)</small><textarea maxLength={2000} rows={2} value={description} onChange={(e) => setDescription(e.target.value)} data-testid="input-exam-description" /></label>
      <div className="exam-form-row">
        <label>Mark entry opens<input required type="datetime-local" disabled={!windowEditable} value={opens} onChange={(e) => setOpens(e.target.value)} data-testid="input-exam-opens" /></label>
        <label>Mark entry closes<input required type="datetime-local" disabled={!windowEditable} value={closes} onChange={(e) => setCloses(e.target.value)} data-testid="input-exam-closes" /></label>
      </div>
      <p className="exam-hint">Times are entered in school time ({tz}). {!windowEditable && "Once mark entry has opened, use Extend deadline or Reopen instead."}</p>
      <label>Remind teachers before the deadline (hours)<input type="number" min={1} max={720} step={1} value={reminder} onChange={(e) => setReminder(e.target.value)} data-testid="input-exam-reminder" /></label>
      <fieldset className="exam-classes" disabled={!draft}><legend>Participating classes</legend>
        {config.isLoading ? <small>Loading classes…</small> : (config.data?.standards ?? []).filter((s) => s.classes.some((c) => c.isActive)).map((standard) => {
          const active = standard.classes.filter((c) => c.isActive);
          const all = active.every((c) => classIds.includes(c.id));
          return <div key={standard.id} className="exam-class-row"><label className="exam-standard-toggle"><input type="checkbox" checked={all} onChange={() => setClassIds((old) => all ? old.filter((id) => !active.some((c) => c.id === id)) : [...new Set([...old, ...active.map((c) => c.id)])])} /> Standard {standard.number}</label>{active.map((c) => <label key={c.id} className="exam-class-choice"><input type="checkbox" checked={classIds.includes(c.id)} onChange={() => toggle(c.id)} data-testid={`check-class-${standard.number}${c.code}`} /> {standard.number}{c.code}</label>)}</div>;
        })}
        {!config.isLoading && !(config.data?.standards ?? []).some((s) => s.classes.some((c) => c.isActive)) && <small>No active classes. Activate classes in Academic setup first.</small>}
        {!draft && <small>Participating classes can only change while the examination is a draft.</small>}
      </fieldset>
      {error && <div className="academic-notice error" role="alert" data-testid="error-exam-form">{errorMessage(error, "The examination could not be saved.")}</div>}
      <div className="form-actions"><button type="button" className="button-secondary" onClick={onClose}>Cancel</button><button className="button-primary" disabled={pending || classIds.length === 0} data-testid="button-save-examination">{pending ? "Saving…" : exam ? "Save changes" : "Create draft"}</button></div>
    </form>
  </Modal>;
}

// ───────────────────────── Detail ─────────────────────────

function ExaminationDetailView({ schoolId, examinationId, canManage, picker }: { schoolId: string; examinationId: string; canManage: boolean; picker: ReactNode }) {
  const query = useGetExamination(schoolId, examinationId, { query: { queryKey: getGetExaminationQueryKey(schoolId, examinationId), refetchInterval: 60_000 } });
  const invalidate = useInvalidateExaminations(schoolId);
  const [dialog, setDialog] = useState<null | "edit" | "extend" | "reopen">(null);
  const [notice, setNotice] = useState("");
  const status = useSetExaminationStatus();
  const visibility = useSetExaminationResultsVisibility();
  const detail = query.data;
  const back = <Link href="/examinations" className="quiet-link" data-testid="link-back-examinations"><ArrowLeft size={15} /> All examinations</Link>;
  if (query.isLoading) return <div className="exam-page">{back}<div className="surface skeleton" style={{ minHeight: 220 }} /></div>;
  if (query.isError || !detail) return <div className="exam-page">{back}{picker}<div className="student-empty"><LockKeyhole size={24} /><h2>Examination not available</h2><p>It may not exist, or you may not be allocated to it.</p></div></div>;
  const exam = detail.examination;
  const done = (message: string) => { invalidate(exam.id); setNotice(message); setDialog(null); };
  const setStatus = (value: "active" | "draft" | "archived", message: string) => status.mutate({ schoolId, examinationId, data: { status: value } }, { onSuccess: () => done(message) });
  const canExtend = canManage && exam.status === "active" && (exam.phase === "open" || exam.phase === "upcoming");
  const canReopen = canManage && exam.phase === "closed";
  return <div className="exam-page">
    {back}
    <Heading title={exam.name} subtitle={`${exam.academicYearName}${exam.description ? ` · ${exam.description}` : ""}`} action={<PhaseBadge phase={exam.phase} />} />
    {notice && <div className="success-notice" role="status" data-testid="status-exam-detail-success"><Check size={15} /><span>{notice}</span><button onClick={() => setNotice("")} aria-label="Dismiss"><X size={14} /></button></div>}
    {(status.isError || visibility.isError) && <div className="academic-notice error" role="alert" data-testid="error-exam-action">{errorMessage(status.error ?? visibility.error, "That action could not be completed.")}</div>}

    <section className="surface exam-window" data-testid="section-window">
      <div className="section-head"><div><span className="eyebrow">MARK-ENTRY WINDOW</span><h2>When teachers can enter marks</h2></div><span className="quiet-count">{exam.timezone}</span></div>
      <div className="exam-window-grid">
        <div><small>Opens</small><b data-testid="text-opens">{formatWhen(exam.markEntryOpensAt, exam.timezone)}</b></div>
        <div><small>Closes</small><b data-testid="text-closes">{formatWhen(exam.markEntryClosesAt, exam.timezone)}</b></div>
        <div><small>Status</small><b>{exam.status === "draft" ? "Draft" : exam.status === "active" ? "Active" : "Archived"}</b></div>
      </div>
      <p className="exam-hint">These dates define when marks can be entered or edited — not when students write the examination. Entry locks automatically at the closing time.</p>
      {canManage && exam.status !== "archived" && <div className="exam-actions">
        <button className="button-secondary" onClick={() => setDialog("edit")} data-testid="button-edit-examination"><Pencil size={14} /> Edit</button>
        {exam.status === "draft" && <button className="button-primary" disabled={status.isPending} onClick={() => setStatus("active", "Examination activated. Teachers can enter marks during the window.")} data-testid="button-activate"><Check size={14} /> Activate</button>}
        {exam.status === "active" && exam.phase === "upcoming" && <button className="button-secondary" disabled={status.isPending} onClick={() => setStatus("draft", "Examination returned to draft.")} data-testid="button-return-draft">Return to draft</button>}
        {canExtend && <button className="button-secondary" onClick={() => setDialog("extend")} data-testid="button-extend"><CalendarClock size={14} /> Extend deadline</button>}
        {canReopen && <button className="button-primary" onClick={() => setDialog("reopen")} data-testid="button-reopen"><RotateCcw size={14} /> Reopen mark entry</button>}
        <button className="button-secondary" disabled={status.isPending} onClick={() => { if (window.confirm("Archive this examination? It becomes read-only and cannot be reopened.")) setStatus("archived", "Examination archived."); }} data-testid="button-archive">Archive</button>
      </div>}
    </section>

    <AllocationSection schoolId={schoolId} exam={exam} canManage={canManage} onChanged={(m) => done(m)} />

    {canManage && <section className="surface exam-visibility" data-testid="section-visibility">
      <div className="section-head"><div><span className="eyebrow">RESULT VISIBILITY</span><h2>{exam.resultsPublished ? "Results are published" : "Results are hidden"}</h2></div></div>
      <p className="exam-hint">Controls when results and analytical reports become visible to permitted users. This is separate from mark-entry locking: closing mark entry does not publish results, and publishing does not reopen entry.</p>
      <div className="exam-actions"><button className={exam.resultsPublished ? "button-secondary" : "button-primary"} disabled={visibility.isPending} onClick={() => visibility.mutate({ schoolId, examinationId, data: { published: !exam.resultsPublished } }, { onSuccess: () => done(exam.resultsPublished ? "Results hidden from other users." : "Results published to permitted users.") })} data-testid="button-toggle-results">{exam.resultsPublished ? <><EyeOff size={14} /> Hide results</> : <><Eye size={14} /> Publish results</>}</button>{exam.resultsPublishedAt && <small>Published {formatWhen(exam.resultsPublishedAt, exam.timezone)}</small>}</div>
    </section>}

    <section className="surface"><div className="section-head"><div><span className="eyebrow">PARTICIPATING SUBJECTS</span><h2>{detail.subjects.length} subjects</h2></div></div>
      <div className="exam-chips">{detail.subjects.map((s) => <span key={s.subjectId} className="exam-chip" title={s.standards.map((x) => `Std ${x.standardNumber}: /${x.maximumMarks}`).join(" · ")}>{s.subjectName}{s.isCapa ? " · CAPA" : ""}</span>)}</div></section>

    {canManage && <DeadlineHistory detail={detail} />}

    {dialog === "edit" && <ExamFormDialog schoolId={schoolId} exam={exam} onClose={() => setDialog(null)} onSaved={(n) => done(`${n} updated.`)} />}
    {(dialog === "extend" || dialog === "reopen") && <DeadlineDialog schoolId={schoolId} exam={exam} kind={dialog === "extend" ? "extension" : "reopening"} onClose={() => setDialog(null)} onDone={done} />}
  </div>;
}

function AllocationSection({ schoolId, exam, canManage, onChanged }: { schoolId: string; exam: Examination; canManage: boolean; onChanged: (message: string) => void }) {
  const users = useGetUsers({ schoolId }, { query: { queryKey: getGetUsersQueryKey({ schoolId }), enabled: canManage } });
  const allocate = useAllocateExaminationTeacher();
  const change = useChangeExaminationAllocation();
  const remove = useRemoveExaminationAllocation();
  const [teacherId, setTeacherId] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [changing, setChanging] = useState<ExaminationClass | null>(null);
  const teachers = (users.data ?? []).filter((u) => u.status === "active" && u.memberships.some((m) => m.schoolId === schoolId && m.role === "teacher" && m.isActive));
  const free = exam.classes.filter((c) => !c.teacherUserId);
  const locked = exam.status === "archived";
  const error = allocate.error ?? change.error ?? remove.error;
  return <section className="surface exam-allocations" data-testid="section-allocations">
    <div className="section-head"><div><span className="eyebrow">TEACHER ALLOCATIONS</span><h2>Class allocations</h2></div><span className="quiet-count">A teacher covers every subject in their class</span></div>
    {error && <div className="academic-notice error" role="alert" data-testid="error-allocation">{errorMessage(error, "The allocation could not be saved.")}</div>}
    <div className="table-wrap"><table className="data-table"><thead><tr><th>Class</th><th>Allocated teacher</th><th>Mark-entry progress</th>{canManage && <th />}</tr></thead>
      <tbody>{exam.classes.map((c) => <tr key={c.classId} data-testid={`row-class-${c.label.replace(/\s/g, "-")}`}><td><b>{c.label}</b></td><td>{c.teacherName ?? <span className="exam-unallocated">Not allocated</span>}</td><td><ProgressBar {...c.progress} /></td>
        {canManage && <td className="exam-row-actions">{c.allocationId && !locked && <><button className="icon-button" title="Change teacher" aria-label={`Change teacher for ${c.label}`} onClick={() => setChanging(c)} data-testid={`button-change-${c.label.replace(/\s/g, "-")}`}><UserRoundCog size={15} /></button><button className="icon-button" title="Remove allocation" aria-label={`Remove allocation for ${c.label}`} disabled={remove.isPending} onClick={() => remove.mutate({ schoolId, examinationId: exam.id, allocationId: c.allocationId! }, { onSuccess: () => onChanged(`${c.label} is no longer allocated.`) })} data-testid={`button-remove-${c.label.replace(/\s/g, "-")}`}><Trash2 size={15} /></button></>}</td>}</tr>)}</tbody></table></div>
    {canManage && !locked && free.length > 0 && <form className="exam-allocate-form" onSubmit={(e) => { e.preventDefault(); allocate.mutate({ schoolId, examinationId: exam.id, data: { teacherUserId: teacherId, classIds: picked } }, { onSuccess: (r) => { setPicked([]); onChanged(`${r.createdCount} class${r.createdCount === 1 ? "" : "es"} allocated.`); } }); }}>
      <b>Allocate a teacher</b>
      <select required value={teacherId} onChange={(e) => setTeacherId(e.target.value)} aria-label="Teacher" data-testid="select-allocate-teacher"><option value="">Choose a teacher</option>{teachers.map((t) => <option key={t.id} value={t.id}>{t.fullName}</option>)}</select>
      <div className="exam-class-picks">{free.map((c) => <label key={c.classId} className="exam-class-choice"><input type="checkbox" checked={picked.includes(c.classId)} onChange={() => setPicked((old) => old.includes(c.classId) ? old.filter((x) => x !== c.classId) : [...old, c.classId])} data-testid={`check-allocate-${c.label.replace(/\s/g, "-")}`} /> {c.label}</label>)}</div>
      <button className="button-primary" disabled={!teacherId || picked.length === 0 || allocate.isPending} data-testid="button-allocate">{allocate.isPending ? "Allocating…" : "Allocate"}</button>
    </form>}
    {canManage && free.length === 0 && exam.classes.length > 0 && <p className="exam-hint"><ShieldCheck size={13} /> Every participating class has an allocated teacher.</p>}
    {changing && <Modal title={`Change teacher for ${changing.label}`} subtitle="The new teacher takes over the whole class for this examination." onClose={() => setChanging(null)}><ChangeTeacher teachers={teachers.filter((t) => t.id !== changing.teacherUserId)} pending={change.isPending} error={change.error} onSubmit={(id) => change.mutate({ schoolId, examinationId: exam.id, allocationId: changing.allocationId!, data: { teacherUserId: id } }, { onSuccess: () => { onChanged(`${changing.label} reassigned.`); setChanging(null); } })} /></Modal>}
  </section>;
}

function ChangeTeacher({ teachers, pending, error, onSubmit }: { teachers: Array<{ id: string; fullName: string }>; pending: boolean; error: unknown; onSubmit: (id: string) => void }) {
  const [id, setId] = useState("");
  return <form className="form-stack" onSubmit={(e) => { e.preventDefault(); onSubmit(id); }}><label>New teacher<select required value={id} onChange={(e) => setId(e.target.value)} data-testid="select-change-teacher"><option value="">Choose a teacher</option>{teachers.map((t) => <option key={t.id} value={t.id}>{t.fullName}</option>)}</select></label>{error ? <div className="academic-notice error" role="alert">{errorMessage(error, "Could not change the allocation.")}</div> : null}<div className="form-actions"><button className="button-primary" disabled={!id || pending} data-testid="button-confirm-change">{pending ? "Saving…" : "Change teacher"}</button></div></form>;
}

function DeadlineDialog({ schoolId, exam, kind, onClose, onDone }: { schoolId: string; exam: Examination; kind: "extension" | "reopening"; onClose: () => void; onDone: (message: string) => void }) {
  const extend = useExtendExaminationDeadline();
  const reopen = useReopenExamination();
  const [closesAt, setClosesAt] = useState("");
  const [reason, setReason] = useState("");
  const mutation = kind === "extension" ? extend : reopen;
  const label = kind === "extension" ? "Extend deadline" : "Reopen mark entry";
  function submit(event: FormEvent) {
    event.preventDefault();
    const vars = { schoolId, examinationId: exam.id, data: { closesAt, reason: reason.trim() } };
    const options = { onSuccess: () => onDone(kind === "extension" ? "Deadline extended. Allocated teachers have been notified." : "Mark entry reopened. Allocated teachers have been notified.") };
    if (kind === "extension") extend.mutate(vars, options); else reopen.mutate(vars, options);
  }
  return <Modal title={label} subtitle={`Currently closes ${formatWhen(exam.markEntryClosesAt, exam.timezone)} (${exam.timezone}).`} onClose={onClose}>
    <form className="form-stack" onSubmit={submit}>
      <label>New closing time<input required type="datetime-local" value={closesAt} onChange={(e) => setClosesAt(e.target.value)} data-testid="input-new-closes" /></label>
      <label>Reason <small>(required, recorded in the audit trail)</small><textarea required minLength={5} maxLength={1000} rows={3} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="input-deadline-reason" /></label>
      {mutation.isError && <div className="academic-notice error" role="alert" data-testid="error-deadline">{errorMessage(mutation.error, "The deadline could not be changed.")}</div>}
      <div className="form-actions"><button type="button" className="button-secondary" onClick={onClose}>Cancel</button><button className="button-primary" disabled={mutation.isPending || reason.trim().length < 5 || !closesAt} data-testid="button-confirm-deadline">{mutation.isPending ? "Saving…" : label}</button></div>
    </form>
  </Modal>;
}

function DeadlineHistory({ detail }: { detail: ExaminationDetail }) {
  const tz = detail.examination.timezone;
  return <section className="surface" data-testid="section-deadline-history"><div className="section-head"><div><span className="eyebrow">DEADLINE HISTORY</span><h2>Extensions and reopenings</h2></div></div>
    {detail.deadlineChanges.length === 0 ? <p className="exam-hint">The deadline has not been changed.</p> : <div className="activity-list">{detail.deadlineChanges.map((c) => <article className="activity-row" key={c.id} data-testid={`deadline-change-${c.id}`}><span className="activity-node"><span /></span><div className="activity-copy"><b>{c.kind === "extension" ? "Deadline extended" : "Mark entry reopened"}</b><p>{formatWhen(c.previousClosesAt, tz)} <ArrowRight size={11} /> {formatWhen(c.newClosesAt, tz)}</p><p>“{c.reason}”</p><small>{c.changedByName} · {formatWhen(c.createdAt, tz)}</small></div></article>)}</div>}
  </section>;
}
