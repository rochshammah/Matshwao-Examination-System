import {
  memo, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore,
  type KeyboardEvent,
} from "react";
import { Link, useSearch } from "wouter";
import {
  getGetMarksSheetQueryKey,
  saveSubjectMarks,
  useGetMarksSheet,
} from "@workspace/api-client-react";
import type { CurrentUser, MarksSheet, MarksSheetStudent } from "@workspace/api-client-react";
import {
  AlertTriangle, ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ArrowUpDown, Check, CircleAlert,
  Loader2, LockKeyhole, RefreshCw, Search, WifiOff,
} from "lucide-react";
import {
  MarksAutosave, SaveFailure, cellKey,
  type Cell, type SaveFn, type Summary,
} from "../lib/marksAutosave";

type Props = { current: CurrentUser; examinationId: string; classId: string };
type SortKey = "number" | "name" | "gender" | "marks" | "status";

function toSaveFailure(error: unknown): SaveFailure {
  const e = error as { status?: number; data?: { error?: string; code?: string } } | null;
  if (e && typeof e.status === "number") {
    if (e.status === 401) return new SaveFailure("locked", "Your session has ended. Sign in again to keep saving.", "unauthenticated");
    if (e.status === 403) return new SaveFailure("locked", e.data?.error ?? "You can no longer save marks for this class.", e.data?.code ?? "forbidden");
    if (e.status >= 400 && e.status < 500) return new SaveFailure("server", e.data?.error ?? "The marks could not be saved.");
    return new SaveFailure("server", "Failed to save. Please try again.");
  }
  return new SaveFailure("network", "Connection lost");
}

function formatWhen(value: string | null, timeZone: string) {
  if (!value) return "Not set";
  return new Intl.DateTimeFormat("en-GB", { timeZone, dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}

function statusRank(cell: Cell | undefined): number {
  if (!cell) return 5;
  switch (cell.status) {
    case "invalid": case "error": case "conflict": return 0;
    case "dirty": case "saving": return 1;
    default: return cell.server.marks === null ? 2 : 3;
  }
}

export default function MarksEntryPage({ current, examinationId, classId }: Props) {
  const search = useSearch();
  const schoolParam = new URLSearchParams(search).get("school");
  const schoolId = schoolParam ?? current.memberships[0]?.schoolId ?? "";
  const sheetQuery = useGetMarksSheet(schoolId, examinationId, classId, {
    query: { queryKey: getGetMarksSheetQueryKey(schoolId, examinationId, classId), enabled: Boolean(schoolId), refetchOnWindowFocus: false, staleTime: Infinity },
  });
  const back = <Link href="/examinations" className="quiet-link" data-testid="link-back-marks"><ArrowLeft size={15} /> My examinations</Link>;
  if (!schoolId) return <div className="marks-page">{back}<div className="student-empty"><LockKeyhole size={24} /><h2>Choose a school first</h2><p>Open this class from your examinations list.</p></div></div>;
  if (sheetQuery.isLoading) return <div className="marks-page">{back}<div className="surface skeleton" style={{ minHeight: 320 }} /></div>;
  if (sheetQuery.isError || !sheetQuery.data) {
    const status = (sheetQuery.error as { status?: number } | null)?.status;
    return <div className="marks-page">{back}<div className="student-empty" role="alert" data-testid="error-marks-sheet"><LockKeyhole size={24} /><h2>{status === 403 ? "This class is not allocated to you" : "Marks sheet unavailable"}</h2><p>{status === 403 ? "You can only enter marks for classes a Super Teacher has allocated to you." : "We could not load this class. Try again in a moment."}</p>{status !== 403 && <button className="button-secondary" onClick={() => sheetQuery.refetch()}>Try again</button>}</div></div>;
  }
  return <MarksSheetEditor key={`${examinationId}:${classId}`} schoolId={schoolId} examinationId={examinationId} classId={classId} sheet={sheetQuery.data} reload={async () => { await sheetQuery.refetch(); }} reloading={sheetQuery.isFetching} back={back} />;
}

function MarksSheetEditor({ schoolId, examinationId, classId, sheet, reload, reloading, back }: {
  schoolId: string; examinationId: string; classId: string; sheet: MarksSheet;
  reload: () => Promise<void>; reloading: boolean; back: React.ReactNode;
}) {
  const ctx = useRef({ schoolId, examinationId, classId });
  const subjectsRef = useRef(sheet.subjects);
  subjectsRef.current = sheet.subjects;

  const engineRef = useRef<MarksAutosave | null>(null);
  if (!engineRef.current) {
    const save: SaveFn = async (subjectId, entries) => {
      const c = ctx.current;
      try {
        const result = await saveSubjectMarks(c.schoolId, c.examinationId, c.classId, subjectId, { entries });
        return result.outcomes.map((o) => ({
          enrollmentId: o.enrollmentId, status: o.status, marks: o.marks, version: o.version,
          updatedByName: o.updatedByName, message: o.message,
        }));
      } catch (error) {
        throw toSaveFailure(error);
      }
    };
    engineRef.current = new MarksAutosave({
      autosave: false, // teachers save explicitly with the Save button
      save,
      maximumFor: (subjectId) => subjectsRef.current.find((s) => s.subjectId === subjectId)?.maximumMarks ?? 0,
    });
  }
  const engine = engineRef.current;
  useSyncExternalStore(engine.subscribe, engine.getRevision);
  const summary = engine.summary();

  // Seed (and later refresh) the engine from the server snapshot.
  useEffect(() => {
    const stored = new Map(sheet.entries.map((e) => [cellKey(e.enrollmentId, e.subjectId), e]));
    engine.load(sheet.students.flatMap((student) => sheet.subjects.map((subject) => {
      const found = stored.get(cellKey(student.enrollmentId, subject.subjectId));
      return { enrollmentId: student.enrollmentId, subjectId: subject.subjectId, marks: found?.marks ?? null, version: found?.version ?? null };
    })));
    setSortEpoch((n) => n + 1);
  }, [sheet, engine]);

  useEffect(() => {
    const online = () => engine.setNetworkAvailable(true);
    const offline = () => engine.setNetworkAvailable(false);
    window.addEventListener("online", online);
    window.addEventListener("offline", offline);
    if (!navigator.onLine) engine.setNetworkAvailable(false);
    return () => { window.removeEventListener("online", online); window.removeEventListener("offline", offline); engine.dispose(); };
  }, [engine]);

  useEffect(() => {
    const guard = (event: BeforeUnloadEvent) => {
      if (!engine.summary().allSaved) { event.preventDefault(); event.returnValue = ""; }
    };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [engine]);

  const [subjectId, setSubjectId] = useState(sheet.subjects[0]?.subjectId ?? "");
  const [query, setQuery] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("name");
  const [sortDir, setSortDir] = useState<1 | -1>(1);
  const [sortEpoch, setSortEpoch] = useState(0);
  const subject = sheet.subjects.find((s) => s.subjectId === subjectId) ?? sheet.subjects[0];
  const editable = sheet.access.canEdit && !summary.locked && summary.connection !== "offline";

  // Order is recomputed only when the sort, search, subject or server data change, so rows do not jump while typing.
  const rows = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const list = sheet.students.filter((s) => !needle || s.fullName.toLowerCase().includes(needle) || s.studentNumber.toLowerCase().includes(needle));
    const cellOf = (s: MarksSheetStudent) => engine.get(cellKey(s.enrollmentId, subject?.subjectId ?? ""));
    const value = (s: MarksSheetStudent): string | number => {
      switch (sortKey) {
        case "number": return s.studentNumber.toLowerCase();
        case "gender": return s.gender;
        case "marks": return cellOf(s)?.server.marks ?? Number.POSITIVE_INFINITY; // blanks last
        case "status": return statusRank(cellOf(s));
        default: return s.fullName.toLowerCase();
      }
    };
    return [...list].sort((a, b) => {
      const x = value(a); const y = value(b);
      const cmp = typeof x === "number" && typeof y === "number" ? (x === y ? 0 : x < y ? -1 : 1) : String(x).localeCompare(String(y), undefined, { numeric: true });
      return (cmp || a.fullName.localeCompare(b.fullName)) * sortDir;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sheet.students, query, sortKey, sortDir, subject?.subjectId, sortEpoch, engine]);

  const inputs = useRef<Array<HTMLInputElement | null>>([]);
  const focusRow = useCallback((index: number) => {
    const el = inputs.current[index];
    if (el) { el.focus(); el.select(); }
  }, []);

  // Land on the first pending student whenever a subject opens.
  useEffect(() => {
    const first = rows.findIndex((s) => engine.get(cellKey(s.enrollmentId, subject?.subjectId ?? ""))?.server.marks === null);
    if (editable) focusRow(Math.max(0, first));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subject?.subjectId]);

    const onKeyDown = useCallback((event: KeyboardEvent<HTMLInputElement>, index: number, key: string) => {
    if (event.key === "Enter" || event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const up = event.key === "ArrowUp" || (event.key === "Enter" && event.shiftKey);
      focusRow(Math.max(0, index + (up ? -1 : 1)));
    } else if (event.key === "Escape") {
      engine.revert(key);
    }
  }, [engine, focusRow]);

  // Unsaved marks stay in memory (and are counted in the header) when moving to another subject.
  function switchSubject(next: string) { setSubjectId(next); }
  const [savedNotice, setSavedNotice] = useState("");
  const saveAll = useCallback(async () => {
    setSavedNotice("");
    const before = engine.summary().unsaved;
    const after = await engine.settle();
    if (after.allSaved && before > 0) setSavedNotice(`Saved ${before} mark${before === 1 ? "" : "s"}.`);
  }, [engine]);
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") { event.preventDefault(); void saveAll(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [saveAll]);
  const subjectIndex = sheet.subjects.findIndex((s) => s.subjectId === subject?.subjectId);
  const nextSubject = sheet.subjects[subjectIndex + 1];

  function sortBy(key: SortKey) {
    if (key === sortKey) setSortDir((d) => (d === 1 ? -1 : 1));
    else { setSortKey(key); setSortDir(1); }
  }
  const sortIcon = (key: SortKey) => key !== sortKey ? <ArrowUpDown size={12} /> : sortDir === 1 ? <ArrowUp size={12} /> : <ArrowDown size={12} />;
  const th = (key: SortKey, label: string, className = "") => (
    <th className={className} aria-sort={key === sortKey ? (sortDir === 1 ? "ascending" : "descending") : "none"}>
      <button className="marks-sort" onClick={() => sortBy(key)} data-testid={`sort-${key}`}>{label}{sortIcon(key)}</button>
    </th>
  );

  const progress = (id: string) => sheet.students.filter((s) => (engine.get(cellKey(s.enrollmentId, id))?.server.marks ?? null) !== null).length;
  const tz = sheet.examination.timezone;
  const subjectEntered = subject ? progress(subject.subjectId) : 0;

  return <div className="marks-page" data-testid="marks-page">
    {back}
    <div className="page-heading">
      <div>
        <div className="eyebrow">MARKS ENTRY</div>
        <h1>{sheet.class.label} · {sheet.examination.name}</h1>
        <p>{sheet.examination.academicYearName} · Mark entry {formatWhen(sheet.examination.markEntryOpensAt, tz)} to {formatWhen(sheet.examination.markEntryClosesAt, tz)} ({tz})</p>
      </div>
      <div className="marks-save-area">
        <SaveIndicator summary={summary} onRetry={() => engine.retry()} />
        <button className="button-primary" onClick={() => { void saveAll(); }} disabled={!editable || summary.saving > 0 || (summary.unsaved + summary.failed === 0)} data-testid="button-save-marks">{summary.saving > 0 ? "Saving…" : `Save marks${summary.unsaved + summary.failed > 0 ? ` (${summary.unsaved + summary.failed})` : ""}`}</button>
      </div>
    </div>

    {savedNotice && <div className="success-notice" role="status" data-testid="status-marks-saved"><Check size={15} /><span>{savedNotice}</span><button onClick={() => setSavedNotice("")} aria-label="Dismiss"><span>×</span></button></div>}
    {!sheet.access.canEdit && <div className="academic-notice" role="status" data-testid="banner-read-only"><LockKeyhole size={14} /> <span>{sheet.access.message ?? "This sheet is read-only."}</span></div>}
    {summary.locked && <div className="academic-notice error" role="alert" data-testid="banner-locked"><LockKeyhole size={14} /> <span>{summary.locked.message} Your unsaved changes were not saved.</span></div>}
    {summary.connection === "offline" && <div className="academic-notice error" role="alert" data-testid="banner-offline"><WifiOff size={14} /> <span>You are offline. Marks entry needs an internet connection, so nothing can be saved until you reconnect.</span></div>}

    <section className="surface marks-toolbar">
      <div className="marks-subjects" role="tablist" aria-label="Subjects">
        {sheet.subjects.map((s) => {
          const done = progress(s.subjectId);
          const active = s.subjectId === subject?.subjectId;
          return <button key={s.subjectId} role="tab" aria-selected={active} className={`marks-subject ${active ? "active" : ""} ${done === s.expected && s.expected > 0 ? "complete" : ""}`} onClick={() => switchSubject(s.subjectId)} data-testid={`tab-subject-${s.subjectName}`}>
            <b>{s.subjectName}</b><small>{done}/{s.expected}{s.isCapa ? " · CAPA" : ""}</small>
          </button>;
        })}
      </div>
      <div className="marks-tools">
        <label className="marks-search"><Search size={14} /><input type="search" placeholder="Search name or number" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search students in this class" data-testid="input-marks-search" /></label>
        <button className="button-secondary" onClick={() => { void reload(); }} disabled={reloading} title="Reload the latest marks from the server (unsaved edits are kept)" data-testid="button-reload-marks"><RefreshCw size={14} className={reloading ? "spin" : ""} /> Reload</button>
        {nextSubject && <button className="button-primary" onClick={() => switchSubject(nextSubject.subjectId)} data-testid="button-next-subject">Next: {nextSubject.subjectName} <ArrowRight size={14} /></button>}
      </div>
    </section>

    {subject && <p className="marks-summary" data-testid="text-subject-summary">
      <b>{subject.subjectName}</b> is marked out of <b>{subject.maximumMarks}</b>. {subjectEntered} of {sheet.students.length} entered{subjectEntered < sheet.students.length ? `, ${sheet.students.length - subjectEntered} pending.` : ". All students have marks."} <span className="table-muted">Leave a mark empty if it is not entered yet. Enter 0 for a student who missed the examination.</span>
    </p>}

    <div className="surface marks-table-wrap">
      {sheet.students.length === 0 ? <div className="student-empty"><h2>No students enrolled</h2><p>There are no active students in this class for this academic year.</p></div> :
        <table className="marks-table" data-testid="table-marks">
          <thead><tr>
            <th className="marks-index">#</th>
            {th("number", "Student number")}
            {th("name", "Student name")}
            {th("gender", "Gender", "hide-sm")}
            {th("marks", "Marks obtained", "marks-col")}
            <th className="hide-sm marks-max">Maximum</th>
            {th("status", "Entry status")}
          </tr></thead>
          <tbody>
            {rows.map((student, index) => {
              const key = cellKey(student.enrollmentId, subject?.subjectId ?? "");
              return <MarkRow key={student.enrollmentId} index={index} student={student} cell={engine.get(key)} cellId={key}
                maximum={subject?.maximumMarks ?? 0} editable={editable} engine={engine} inputs={inputs} onKeyDown={onKeyDown} />;
            })}
            {rows.length === 0 && <tr><td colSpan={7} className="marks-none">No students match “{query}”.</td></tr>}
          </tbody>
        </table>}
    </div>
    <p className="exam-hint">Keyboard: <kbd>Enter</kbd> or <kbd>↓</kbd> next student, <kbd>Shift</kbd>+<kbd>Enter</kbd> or <kbd>↑</kbd> previous, <kbd>Tab</kbd> next field, <kbd>Esc</kbd> undo this field. Press <b>Save marks</b> (or <kbd>Ctrl</kbd>+<kbd>S</kbd>) when you have finished; unsaved marks are marked “Unsaved”.</p>
  </div>;
}

function SaveIndicator({ summary, onRetry }: { summary: Summary; onRetry: () => void }) {
  let tone = "ok"; let icon = <Check size={14} />; let text = "All changes saved";
  if (summary.locked) { tone = "bad"; icon = <LockKeyhole size={14} />; text = "Mark entry closed"; }
  else if (summary.connection === "offline") { tone = "bad"; icon = <WifiOff size={14} />; text = "Offline: not saving"; }
  else if (summary.connection === "lost") { tone = "bad"; icon = <WifiOff size={14} />; text = "Connection lost. Retrying…"; }
  else if (summary.failed > 0) { tone = "bad"; icon = <CircleAlert size={14} />; text = `Failed to save ${summary.failed}`; }
  else if (summary.conflicts > 0) { tone = "warn"; icon = <AlertTriangle size={14} />; text = `${summary.conflicts} conflict${summary.conflicts === 1 ? "" : "s"} to resolve`; }
  else if (summary.invalid > 0) { tone = "warn"; icon = <AlertTriangle size={14} />; text = `${summary.invalid} mark${summary.invalid === 1 ? "" : "s"} need correcting`; }
  else if (summary.saving > 0) { tone = "busy"; icon = <Loader2 size={14} className="spin" />; text = "Saving…"; }
  else if (summary.unsaved > 0) { tone = "warn"; icon = <CircleAlert size={14} />; text = `${summary.unsaved} unsaved`; }
  return <div className={`marks-indicator marks-indicator-${tone}`} role="status" aria-live="polite" data-testid="status-save-indicator" data-state={tone}>
    {icon}<span>{text}</span>
    {summary.failed > 0 && !summary.locked && <button onClick={onRetry} data-testid="button-retry-save">Retry</button>}
  </div>;
}

type RowProps = {
  index: number; student: MarksSheetStudent; cell: Cell | undefined; cellId: string; maximum: number; editable: boolean;
  engine: MarksAutosave; inputs: React.MutableRefObject<Array<HTMLInputElement | null>>;
  onKeyDown: (event: KeyboardEvent<HTMLInputElement>, index: number, key: string) => void;
};

// Every prop is stable between keystrokes except the row's own `cell`, so typing re-renders one row, not the table.
const MarkRow = memo(function MarkRow({ index, student, cell, cellId, maximum, editable, engine, inputs, onKeyDown }: RowProps) {
  const status = cell?.status ?? "idle";
  const blank = (cell?.server.marks ?? null) === null;
  return <tr className={`marks-row marks-row-${status}`} data-testid={`row-student-${student.studentNumber}`}>
    <td className="marks-index">{index + 1}</td>
    <td className="marks-number">{student.studentNumber}</td>
    <td className="marks-name">{student.fullName}</td>
    <td className="hide-sm marks-gender">{student.gender === "not_specified" ? "—" : student.gender.charAt(0).toUpperCase() + student.gender.slice(1)}</td>
    <td className="marks-col">
      <input ref={(el) => { inputs.current[index] = el; }} className="marks-input" inputMode="decimal" autoComplete="off" spellCheck={false}
        value={cell?.text ?? ""} readOnly={!editable} aria-readonly={!editable}
        aria-label={`Marks for ${student.fullName}, out of ${maximum}`} aria-invalid={status === "invalid" || status === "conflict" || status === "error"}
        placeholder="—" onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => engine.edit(cellId, e.target.value)} onKeyDown={(e) => onKeyDown(e, index, cellId)}
        data-testid={`input-mark-${student.studentNumber}`} />
    </td>
    <td className="hide-sm marks-max">{maximum}</td>
    <td className="marks-status" data-testid={`status-mark-${student.studentNumber}`} data-status={status}>
      {status === "saving" ? <span className="marks-chip busy"><Loader2 size={12} className="spin" /> Saving…</span>
        : status === "dirty" ? <span className="marks-chip warn">Unsaved</span>
        : status === "saved" ? <span className="marks-chip ok"><Check size={12} /> Saved</span>
        : status === "invalid" ? <span className="marks-chip bad" role="alert">{cell?.message}</span>
        : status === "error" ? <span className="marks-chip bad" role="alert">{cell?.message} <button onClick={() => engine.retry()}>Retry</button></span>
        : status === "conflict" ? <span className="marks-conflict" role="alert">
            <b>Changed by {cell?.conflict?.updatedByName ?? "someone else"}.</b> Latest value: <b>{cell?.conflict?.marks === null ? "blank" : cell?.conflict?.marks}</b>
            <span><button onClick={() => engine.resolveConflict(cellId, "reload")} data-testid={`button-reload-latest-${student.studentNumber}`}>Use latest</button><button onClick={() => engine.resolveConflict(cellId, "overwrite")} data-testid={`button-keep-mine-${student.studentNumber}`}>Keep mine</button></span>
          </span>
        : blank ? <span className="marks-chip muted">Pending</span> : <span className="marks-chip muted">Entered</span>}
    </td>
  </tr>;
});
