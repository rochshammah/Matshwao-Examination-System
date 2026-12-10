import { useEffect, type ReactNode } from "react";
import type { ExaminationPhase } from "@workspace/api-client-react";
import { X } from "lucide-react";

export const PHASE_LABEL: Record<ExaminationPhase, string> = {
  draft: "Draft",
  upcoming: "Upcoming",
  open: "Mark entry open",
  closed: "Mark entry closed",
  archived: "Archived",
};

export function errorMessage(error: unknown, fallback: string): string {
  const data = (error as { data?: { error?: string } } | null)?.data;
  return data?.error ?? fallback;
}

export function formatWhen(value: string | null, timeZone: string): string {
  if (!value) return "Not set";
  return new Intl.DateTimeFormat("en-GB", { timeZone, dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}

/** ISO instant -> `YYYY-MM-DDTHH:mm` wall-clock in the school's zone, for datetime-local inputs. */
export function toLocalInput(value: string | null, timeZone: string): string {
  if (!value) return "";
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
  }).formatToParts(new Date(value));
  const p = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return `${p("year")}-${p("month")}-${p("day")}T${p("hour")}:${p("minute")}`;
}

export function PhaseBadge({ phase }: { phase: ExaminationPhase }) {
  return <span className={`exam-phase exam-phase-${phase}`} data-testid={`badge-phase-${phase}`}>{phase === "open" && <i />}{PHASE_LABEL[phase]}</span>;
}

export function ProgressBar({ entered, expected, percent }: { entered: number; expected: number; percent: number | null }) {
  if (expected === 0) return <span className="table-muted">No enrolled students yet</span>;
  return <div className="exam-progress" title={`${entered} of ${expected} marks entered`}><div><span style={{ width: `${percent ?? 0}%` }} /></div><small>{entered === 0 ? "No marks entered yet" : `${entered} / ${expected} · ${percent}%`}</small></div>;
}

export function Modal({ title, subtitle, onClose, children }: { title: string; subtitle: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}><section className="modal-card" role="dialog" aria-modal="true" aria-label={title}><div className="modal-top"><div><span className="eyebrow">EXAMINATIONS</span><h2>{title}</h2><p>{subtitle}</p></div><button className="icon-button" onClick={onClose} aria-label="Close dialog" data-testid="button-close-dialog"><X size={17} /></button></div>{children}</section></div>;
}

