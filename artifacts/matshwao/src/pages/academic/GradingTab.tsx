import { useEffect, useMemo, useState, type FormEvent } from "react";
import { CheckCheck, Percent } from "lucide-react";
import { GradeCode, type GradeBoundary } from "@workspace/api-client-react";
import { FieldError } from "./AcademicModal";
import type {
  AcademicTabProps,
  SaveGradeBoundaries,
} from "./types";

const GRADE_CODES = Object.values(GradeCode) as GradeBoundary["grade"][];

export function GradingTab({
  configuration,
  canManage,
  busy,
  onSaveBoundaries,
}: AcademicTabProps & { onSaveBoundaries: SaveGradeBoundaries }) {
  const savedValues = useMemo(
    () =>
      Object.fromEntries(
        configuration.gradeBoundaries.map((boundary) => [
          boundary.grade,
          String(boundary.minimumPercent),
        ]),
      ),
    [configuration.gradeBoundaries],
  );
  const [values, setValues] = useState<Record<string, string>>({});
  const [error, setError] = useState("");

  useEffect(() => {
    setValues({ ...savedValues, U: savedValues.U ?? "0" });
  }, [savedValues]);

  const boundaryValues = GRADE_CODES.map((grade) => Number(values[grade]));
  const allConfigured = GRADE_CODES.every(
    (grade) => values[grade] !== undefined && values[grade] !== "",
  );
  const validScale =
    allConfigured &&
    boundaryValues.every(
      (value) =>
        Number.isFinite(value) &&
        value >= 0 &&
        value <= 100 &&
        Math.round(value * 100) === value * 100,
    ) &&
    boundaryValues[boundaryValues.length - 1] === 0 &&
    boundaryValues.every(
      (value, index) => index === 0 || value < boundaryValues[index - 1],
    );

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    if (!allConfigured) {
      setError("Enter a minimum percentage for every grade from A through U.");
      return;
    }
    if (!validScale) {
      setError(
        "Minimum percentages must descend from A to U, stay between 0 and 100, and end with U at 0%.",
      );
      return;
    }
    const boundaries = GRADE_CODES.map((grade) => ({
      grade,
      minimumPercent: Number(values[grade]),
    }));
    await onSaveBoundaries(boundaries);
  }

  return (
    <section className="academic-section">
      <div className="academic-section-intro">
        <div className="academic-section-icon"><Percent size={18} /></div>
        <div>
          <h2>Grading boundaries</h2>
          <p>Set each grade’s minimum percentage. Upper limits are derived from the next grade, so the scale cannot leave gaps.</p>
        </div>
      </div>
      <div className="academic-grade-note">
        <CheckCheck size={17} />
        <span>
          A result receives the highest grade whose minimum it meets. This creates complete, non-overlapping ranges from 0% to 100%.
        </span>
      </div>
      <form onSubmit={(event) => void submit(event)}>
        <div className="academic-grade-table-wrap">
          <table className="academic-grade-table">
            <thead>
              <tr>
                <th>Grade</th>
                <th>Minimum percentage</th>
                <th>Result range</th>
              </tr>
            </thead>
            <tbody>
              {GRADE_CODES.map((grade, index) => {
                const minimum = values[grade] === undefined || values[grade] === ""
                  ? null
                  : Number(values[grade]);
                const upper = index === 0
                  ? 100
                  : values[GRADE_CODES[index - 1]] === undefined ||
                    values[GRADE_CODES[index - 1]] === ""
                    ? null
                    : Number(values[GRADE_CODES[index - 1]]);
                const range =
                  minimum === null || upper === null || minimum > upper
                    ? "—"
                    : index === 0
                      ? `${minimum}%–100%`
                      : `${minimum}%–<${upper}%`;
                return (
                  <tr key={grade}>
                    <td><span className="academic-grade-letter">{grade}</span></td>
                    <td>
                      <div className="academic-percent-input">
                        <input
                          type="number"
                          min="0"
                          max="100"
                          step="0.01"
                          value={values[grade] ?? ""}
                          disabled={!canManage || busy || grade === "U"}
                          required
                          aria-label={`Minimum percentage for grade ${grade}`}
                          onChange={(event) => {
                            setValues((current) => ({
                              ...current,
                              [grade]: event.target.value,
                            }));
                          }}
                        />
                        <span>%</span>
                      </div>
                    </td>
                    <td className="academic-grade-range">{range}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {error && <FieldError>{error}</FieldError>}
        {canManage && (
          <div className="academic-grade-actions">
            <span>
              {configuration.gradeBoundaries.length === GRADE_CODES.length
                ? "Saved grading scale"
                : "No grading scale saved yet"}
            </span>
            <button className="button-primary" type="submit" disabled={busy}>
              {busy ? "Saving…" : "Save grading scale"}
            </button>
          </div>
        )}
      </form>
      {!canManage && (
        <p className="academic-readonly-note">Grading boundaries are read-only for your account.</p>
      )}
    </section>
  );
}
