import { useState, type FormEvent } from "react";
import { CalendarDays, Check, Pencil, Plus, RotateCcw } from "lucide-react";
import { AcademicModal, FieldError } from "./AcademicModal";
import type {
  AcademicTabProps,
  AcademicYear,
  AcademicYearInput,
  SaveAcademicYear,
} from "./types";

export function AcademicYearsTab({
  configuration,
  canManage,
  busy,
  onSaveYear,
}: AcademicTabProps & { onSaveYear: SaveAcademicYear }) {
  const [editing, setEditing] = useState<AcademicYear | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const activeYear = configuration.academicYears.find(
    (year) => year.status === "active",
  );

  async function updateStatus(year: AcademicYear) {
    const nextStatus = year.status === "active" ? "closed" : "active";
    const message =
      nextStatus === "active" && activeYear && activeYear.id !== year.id
        ? `Set ${year.name} as active? ${activeYear.name} will be closed.`
        : `Mark ${year.name} as ${nextStatus}?`;
    if (!window.confirm(message)) return;
    await onSaveYear(year.id, {
      name: year.name,
      startsOn: year.startsOn,
      endsOn: year.endsOn,
      status: nextStatus,
    });
  }

  return (
    <section className="academic-section">
      <div className="academic-section-intro">
        <div className="academic-section-icon"><CalendarDays size={18} /></div>
        <div>
          <h2>Academic years</h2>
          <p>Keep each school year and its date range. Closing a year preserves its records for future reference.</p>
        </div>
        {canManage && (
          <button
            type="button"
            className="button-primary academic-intro-action"
            onClick={() => setIsCreating(true)}
            data-testid="button-add-academic-year"
          >
            <Plus size={16} /> Add year
          </button>
        )}
      </div>
      {!configuration.academicYears.length ? (
        <div className="empty-state academic-empty">
          <div className="empty-icon"><CalendarDays size={20} /></div>
          <h3>No academic years yet</h3>
          <p>Create a year with its start and end dates. Past years stay listed when closed.</p>
          {canManage && (
            <button
              type="button"
              className="button-primary"
              onClick={() => setIsCreating(true)}
            >
              <Plus size={16} /> Create academic year
            </button>
          )}
        </div>
      ) : (
        <div className="table-wrap">
          <table className="data-table academic-table">
            <thead>
              <tr>
                <th>Academic year</th>
                <th>Dates</th>
                <th>Status</th>
                <th>History</th>
                {canManage && <th />}
              </tr>
            </thead>
            <tbody>
              {configuration.academicYears.map((year) => (
                <tr key={year.id}>
                  <td><strong>{year.name}</strong></td>
                  <td>{formatDate(year.startsOn)} – {formatDate(year.endsOn)}</td>
                  <td>
                    <span className={`academic-status ${year.status === "active" ? "is-active" : ""}`}>
                      {year.status === "active" && <i />}
                      {year.status === "active" ? "Active" : "Closed"}
                    </span>
                  </td>
                  <td>{year.status === "closed" ? "Retained" : "Current year"}</td>
                  {canManage && (
                    <td className="academic-actions">
                      <button
                        type="button"
                        className="table-action"
                        disabled={busy}
                        onClick={() => setEditing(year)}
                      >
                        <Pencil size={13} /> Edit
                      </button>
                      <button
                        type="button"
                        className="table-action"
                        disabled={busy}
                        onClick={() => void updateStatus(year)}
                      >
                        {year.status === "active" ? <RotateCcw size={13} /> : <Check size={13} />}
                        {year.status === "active" ? "Close year" : "Set active"}
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!canManage && (
        <p className="academic-readonly-note">Academic years are read-only for your account.</p>
      )}
      {(isCreating || editing) && (
        <AcademicYearEditor
          key={editing?.id ?? "new"}
          year={editing}
          hasOtherActiveYear={Boolean(
            activeYear && activeYear.id !== editing?.id,
          )}
          busy={busy}
          onClose={() => {
            setEditing(null);
            setIsCreating(false);
          }}
          onSave={onSaveYear}
        />
      )}
    </section>
  );
}

function AcademicYearEditor({
  year,
  hasOtherActiveYear,
  busy,
  onClose,
  onSave,
}: {
  year: AcademicYear | null;
  hasOtherActiveYear: boolean;
  busy: boolean;
  onClose: () => void;
  onSave: SaveAcademicYear;
}) {
  const [name, setName] = useState(year?.name ?? "");
  const [startsOn, setStartsOn] = useState(year?.startsOn ?? "");
  const [endsOn, setEndsOn] = useState(year?.endsOn ?? "");
  const [status, setStatus] = useState<AcademicYearInput["status"]>(
    year?.status ?? "closed",
  );
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    if (!name.trim()) {
      setError("Enter an academic year name.");
      return;
    }
    if (!startsOn || !endsOn || startsOn >= endsOn) {
      setError("The end date must be later than the start date.");
      return;
    }
    if (
      status === "active" &&
      hasOtherActiveYear &&
      !window.confirm("Activating this year will close the current active year. Continue?")
    ) {
      return;
    }
    const saved = await onSave(year?.id ?? null, {
      name: name.trim(),
      startsOn,
      endsOn,
      status,
    });
    if (saved) onClose();
  }

  return (
    <AcademicModal
      title={year ? "Edit academic year" : "Create academic year"}
      description="Set the dates and choose whether this year is active or closed."
      onClose={onClose}
    >
      <form className="form-stack" onSubmit={(event) => void submit(event)}>
        <label>
          Year name
          <input
            required
            maxLength={80}
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="For example, 2027"
            autoFocus
          />
        </label>
        <div className="academic-form-grid">
          <label>
            Begins
            <input
              required
              type="date"
              value={startsOn}
              onChange={(event) => setStartsOn(event.target.value)}
            />
          </label>
          <label>
            Ends
            <input
              required
              type="date"
              value={endsOn}
              onChange={(event) => setEndsOn(event.target.value)}
            />
          </label>
        </div>
        <label>
          Status
          <select
            value={status}
            onChange={(event) =>
              setStatus(event.target.value as AcademicYearInput["status"])
            }
          >
            <option value="closed">Closed</option>
            <option value="active">Active</option>
          </select>
        </label>
        {error && <FieldError>{error}</FieldError>}
        <div className="modal-actions">
          <button type="button" className="button-secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="button-primary" disabled={busy}>
            {busy ? "Saving…" : year ? "Save changes" : "Create year"}
          </button>
        </div>
      </form>
    </AcademicModal>
  );
}

function formatDate(value: string) {
  return new Date(`${value}T00:00:00`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}
