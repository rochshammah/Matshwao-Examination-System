import { useMemo, useState, type FormEvent } from "react";
import { BookOpen, Pencil, Plus, Search } from "lucide-react";
import { AcademicModal, FieldError } from "./AcademicModal";
import type {
  AcademicTabProps,
  SaveSubject,
  Subject,
  SubjectInput,
} from "./types";

export function SubjectsTab({
  configuration,
  canManage,
  busy,
  onSaveSubject,
}: AcademicTabProps & { onSaveSubject: SaveSubject }) {
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<Subject | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const filteredSubjects = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return configuration.subjects;
    return configuration.subjects.filter((subject) => {
      const standards = subject.standardSettings
        .map((setting) => `standard ${setting.standardNumber}`)
        .join(" ");
      return `${subject.name} ${subject.code ?? ""} ${standards}`
        .toLowerCase()
        .includes(query);
    });
  }, [configuration.subjects, search]);

  async function toggleActive(subject: Subject) {
    const next = !subject.isActive;
    if (
      !next &&
      !window.confirm(
        `Deactivate ${subject.name}? Existing academic records and examination snapshots will remain unchanged.`,
      )
    ) {
      return;
    }
    await onSaveSubject(subject.id, subjectToInput(subject, next));
  }

  return (
    <section className="academic-section">
      <div className="academic-section-intro">
        <div className="academic-section-icon"><BookOpen size={18} /></div>
        <div>
          <h2>Subjects</h2>
          <p>Configure school-specific subjects, their standards, maximum marks, and calculation settings.</p>
        </div>
        {canManage && (
          <button
            type="button"
            className="button-primary academic-intro-action"
            onClick={() => setIsCreating(true)}
            data-testid="button-add-subject"
          >
            <Plus size={16} /> Add subject
          </button>
        )}
      </div>
      <div className="list-toolbar academic-subject-toolbar">
        <label className="search-field academic-search">
          <Search size={16} />
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search subjects or standards…"
            aria-label="Search subjects"
          />
        </label>
        <span className="toolbar-label">{filteredSubjects.length} subjects</span>
      </div>
      {!filteredSubjects.length ? (
        <div className="empty-state academic-empty">
          <div className="empty-icon"><BookOpen size={20} /></div>
          <h3>{search ? "No matching subjects" : "No subjects configured"}</h3>
          <p>
            {search
              ? "Try another subject name or standard."
              : "Add the subjects this school teaches and assign them to standards."}
          </p>
          {!search && canManage && (
            <button
              type="button"
              className="button-primary"
              onClick={() => setIsCreating(true)}
            >
              <Plus size={16} /> Add a subject
            </button>
          )}
        </div>
      ) : (
        <div className="table-wrap">
          <table className="data-table academic-table academic-subject-table">
            <thead>
              <tr>
                <th>Subject</th>
                <th>Standards and maximum marks</th>
                <th>Classification</th>
                <th>Status</th>
                {canManage && <th />}
              </tr>
            </thead>
            <tbody>
              {filteredSubjects.map((subject) => (
                <tr key={subject.id}>
                  <td>
                    <strong>{subject.name}</strong>
                    {subject.code && <small className="academic-subject-code">{subject.code}</small>}
                  </td>
                  <td>
                    {subject.standardSettings.length ? (
                      <div className="academic-subject-standards">
                        {subject.standardSettings.map((setting) => (
                          <span key={setting.standardId}>
                            S{setting.standardNumber} · {setting.maximumMarks} marks
                          </span>
                        ))}
                      </div>
                    ) : (
                      <span className="table-muted">No standards assigned</span>
                    )}
                  </td>
                  <td>
                    <div className="academic-subject-flags">
                      {subject.isCapa && <span className="academic-tag">CAPA</span>}
                      <span className="academic-muted-tag">
                        {subject.includeInOverall ? "In overall" : "Excluded"}
                      </span>
                    </div>
                  </td>
                  <td>
                    <span className={`academic-status ${subject.isActive ? "is-active" : ""}`}>
                      {subject.isActive && <i />}
                      {subject.isActive ? "Active" : "Inactive"}
                    </span>
                  </td>
                  {canManage && (
                    <td className="academic-actions">
                      <button
                        type="button"
                        className="table-action"
                        disabled={busy}
                        onClick={() => setEditing(subject)}
                      >
                        <Pencil size={13} /> Edit
                      </button>
                      <button
                        type="button"
                        className="table-action"
                        disabled={busy}
                        onClick={() => void toggleActive(subject)}
                      >
                        {subject.isActive ? "Deactivate" : "Activate"}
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
        <p className="academic-readonly-note">Subject settings are read-only for your account.</p>
      )}
      {(isCreating || editing) && (
        <SubjectEditor
          key={editing?.id ?? "new"}
          subject={editing}
          standards={configuration.standards}
          busy={busy}
          onClose={() => {
            setEditing(null);
            setIsCreating(false);
          }}
          onSave={onSaveSubject}
        />
      )}
    </section>
  );
}

function SubjectEditor({
  subject,
  standards,
  busy,
  onClose,
  onSave,
}: {
  subject: Subject | null;
  standards: AcademicTabProps["configuration"]["standards"];
  busy: boolean;
  onClose: () => void;
  onSave: SaveSubject;
}) {
  const [name, setName] = useState(subject?.name ?? "");
  const [code, setCode] = useState(subject?.code ?? "");
  const [isActive, setIsActive] = useState(subject?.isActive ?? true);
  const [isCapa, setIsCapa] = useState(subject?.isCapa ?? false);
  const [includeInOverall, setIncludeInOverall] = useState(
    subject?.includeInOverall ?? true,
  );
  const [maximumMarks, setMaximumMarks] = useState<Record<string, string>>(
    () =>
      Object.fromEntries(
        subject?.standardSettings.map((setting) => [
          setting.standardId,
          String(setting.maximumMarks),
        ]) ?? [],
      ),
  );
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    if (!name.trim()) {
      setError("Enter a subject name.");
      return;
    }
    const standardSettings = standards
      .filter((standard) => maximumMarks[standard.id] !== undefined)
      .map((standard) => ({
        standardId: standard.id,
        maximumMarks: Number(maximumMarks[standard.id]),
      }));
    if (
      standardSettings.some(
        (setting) => !Number.isFinite(setting.maximumMarks) || setting.maximumMarks <= 0,
      )
    ) {
      setError("Enter a maximum mark greater than zero for every assigned standard.");
      return;
    }

    const input: SubjectInput = {
      name: name.trim(),
      code: code.trim() || null,
      isActive,
      isCapa,
      includeInOverall,
      standardSettings,
    };
    const saved = await onSave(subject?.id ?? null, input);
    if (saved) onClose();
  }

  return (
    <AcademicModal
      title={subject ? "Edit subject" : "Add a subject"}
      description="Assign standards and set maximum marks separately for each one."
      onClose={onClose}
    >
      <form className="form-stack academic-subject-form" onSubmit={(event) => void submit(event)}>
        <div className="academic-form-grid">
          <label>
            Subject name
            <input
              required
              maxLength={160}
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="For example, English"
              autoFocus
            />
          </label>
          <label>
            Subject code <span className="academic-optional">Optional</span>
            <input
              maxLength={32}
              value={code}
              onChange={(event) => setCode(event.target.value)}
              placeholder="For example, ENG"
            />
          </label>
        </div>
        <div className="academic-toggle-list">
          <label className="academic-checkbox-row">
            <input
              type="checkbox"
              checked={isActive}
              onChange={(event) => setIsActive(event.target.checked)}
            />
            <span><strong>Active subject</strong><small>Available for school academic work</small></span>
          </label>
          <label className="academic-checkbox-row">
            <input
              type="checkbox"
              checked={isCapa}
              onChange={(event) => setIsCapa(event.target.checked)}
            />
            <span><strong>CAPA subject</strong><small>Mark this subject as CAPA</small></span>
          </label>
          <label className="academic-checkbox-row">
            <input
              type="checkbox"
              checked={includeInOverall}
              onChange={(event) => setIncludeInOverall(event.target.checked)}
            />
            <span><strong>Include in overall calculations</strong><small>May be overridden by each examination snapshot</small></span>
          </label>
        </div>
        <div className="academic-standard-assignment">
          <div className="academic-field-heading">
            <strong>Assign to standards</strong>
            <span>Maximum marks can differ by standard.</span>
          </div>
          {standards.map((standard) => {
            const assigned = maximumMarks[standard.id] !== undefined;
            return (
              <div className="academic-standard-input-row" key={standard.id}>
                <label className="academic-checkbox-row">
                  <input
                    type="checkbox"
                    checked={assigned}
                    onChange={(event) => {
                      setMaximumMarks((current) => {
                        const next = { ...current };
                        if (event.target.checked) next[standard.id] = "";
                        else delete next[standard.id];
                        return next;
                      });
                    }}
                  />
                  <span><strong>Standard {standard.number}</strong><small>{standard.departmentName}</small></span>
                </label>
                <label className="academic-maximum-field">
                  <span>Maximum marks</span>
                  <input
                    type="number"
                    min="0.01"
                    max="999999.99"
                    step="0.01"
                    value={maximumMarks[standard.id] ?? ""}
                    disabled={!assigned}
                    required={assigned}
                    onChange={(event) =>
                      setMaximumMarks((current) => ({
                        ...current,
                        [standard.id]: event.target.value,
                      }))
                    }
                    aria-label={`Maximum marks for Standard ${standard.number}`}
                  />
                </label>
              </div>
            );
          })}
        </div>
        {error && <FieldError>{error}</FieldError>}
        <div className="modal-actions">
          <button type="button" className="button-secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="button-primary" disabled={busy}>
            {busy ? "Saving…" : subject ? "Save changes" : "Create subject"}
          </button>
        </div>
      </form>
    </AcademicModal>
  );
}

function subjectToInput(subject: Subject, isActive = subject.isActive): SubjectInput {
  return {
    name: subject.name,
    code: subject.code,
    isActive,
    isCapa: subject.isCapa,
    includeInOverall: subject.includeInOverall,
    standardSettings: subject.standardSettings.map((setting) => ({
      standardId: setting.standardId,
      maximumMarks: setting.maximumMarks,
    })),
  };
}
