import { useMemo, useState } from "react";
import { Search, School } from "lucide-react";
import type { AcademicTabProps } from "./types";

export function ClassesTab({
  configuration,
  canManage,
  busy,
  onToggleClass,
}: AcademicTabProps & {
  onToggleClass: (classId: string, isActive: boolean) => void;
}) {
  const [search, setSearch] = useState("");
  const filteredStandards = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return configuration.standards;
    return configuration.standards.filter(
      (standard) =>
        `standard ${standard.number}`.includes(query) ||
        standard.classes.some((schoolClass) =>
          `standard ${standard.number}${schoolClass.code}`.includes(query),
        ),
    );
  }, [configuration.standards, search]);

  return (
    <section className="academic-section">
      <div className="academic-section-intro">
        <div className="academic-section-icon"><School size={18} /></div>
        <div>
          <h2>Standards and classes</h2>
          <p>Standards 1–7 include A, B and C class options. Activate only the classes your school uses.</p>
        </div>
      </div>
      <label className="search-field academic-search">
        <Search size={16} />
        <input
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Find a standard or class…"
          aria-label="Search standards and classes"
        />
      </label>
      {filteredStandards.length === 0 ? (
        <div className="empty-state academic-empty">
          <div className="empty-icon"><Search size={20} /></div>
          <h3>No matching classes</h3>
          <p>Try another standard or class letter.</p>
        </div>
      ) : (
        <div className="academic-standard-grid">
          {filteredStandards.map((standard) => (
            <article className="academic-standard-card" key={standard.id}>
              <div className="academic-standard-heading">
                <div>
                  <span className="eyebrow">{standard.departmentName}</span>
                  <h3>Standard {standard.number}</h3>
                </div>
                <span className="academic-standard-count">
                  {standard.classes.filter((schoolClass) => schoolClass.isActive).length} active
                </span>
              </div>
              <div className="academic-class-list">
                {standard.classes.map((schoolClass) => (
                  <div className="academic-class-row" key={schoolClass.id}>
                    <span className="academic-class-name">
                      Standard {standard.number}{schoolClass.code}
                    </span>
                    <span className={`academic-status ${schoolClass.isActive ? "is-active" : ""}`}>
                      {schoolClass.isActive ? "Active" : "Inactive"}
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={schoolClass.isActive}
                      aria-label={`${schoolClass.isActive ? "Deactivate" : "Activate"} Standard ${standard.number}${schoolClass.code}`}
                      className={`academic-switch ${schoolClass.isActive ? "on" : ""}`}
                      disabled={!canManage || busy}
                      onClick={() => {
                        if (
                          schoolClass.isActive &&
                          !window.confirm(
                            `Deactivate Standard ${standard.number}${schoolClass.code}? Existing academic records will remain available.`,
                          )
                        ) {
                          return;
                        }
                        onToggleClass(schoolClass.id, !schoolClass.isActive);
                      }}
                    >
                      <span />
                    </button>
                  </div>
                ))}
              </div>
            </article>
          ))}
        </div>
      )}
      {!canManage && (
        <p className="academic-readonly-note">
          Class status is read-only for your account.
        </p>
      )}
    </section>
  );
}
