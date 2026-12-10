/**
 * Central calculation service.
 *
 * Every percentage is computed from each subject's CONFIGURED maximum marks
 * (taken from the examination's configuration snapshot); no subject total is
 * hardcoded anywhere. Prompt 6 builds the analytical features on this module.
 *
 *   Overall percentage = (total marks obtained / total possible marks) x 100
 *
 * The non-CAPA overall excludes CAPA subjects from BOTH the marks obtained and
 * the maximum possible marks.
 *
 * Blank (`null`) is never treated as zero. A blank subject contributes neither
 * marks nor a maximum; by default an overall figure is only produced once every
 * counted subject has been entered (`requireComplete`), so a half-entered
 * student is not reported as a low performer.
 */
import { fromCents, toCents } from "./marksValidation";

export type GradeBoundary = { grade: string; minimumPercent: number };

export type SubjectScore = {
  subjectId: string;
  /** null = blank (pending). 0 = an entered zero. */
  marks: number | null;
  maximumMarks: number;
  isCapa: boolean;
  includeInOverall: boolean;
};

export type OverallResult = {
  totalObtained: number;
  totalPossible: number;
  /** null when there is nothing to calculate, or entries are incomplete and completeness is required. */
  percentage: number | null;
  subjectsCounted: number;
  pendingSubjects: number;
  complete: boolean;
};

/** (marks / maximum) x 100, exact to the hundredth of a mark. */
export function percentageOf(marks: number, maximumMarks: number): number | null {
  const max = toCents(maximumMarks);
  if (max <= 0) return null;
  return (toCents(marks) * 100) / max;
}

/** The highest grade whose minimum percentage the percentage reaches. */
export function gradeForPercentage(
  percentage: number | null,
  boundaries: readonly GradeBoundary[],
): string | null {
  if (percentage === null) return null;
  const ordered = [...boundaries].sort((a, b) => b.minimumPercent - a.minimumPercent);
  return ordered.find((boundary) => percentage >= boundary.minimumPercent)?.grade ?? null;
}

export function gradeForMarks(
  marks: number | null,
  maximumMarks: number,
  boundaries: readonly GradeBoundary[],
): string | null {
  if (marks === null) return null;
  return gradeForPercentage(percentageOf(marks, maximumMarks), boundaries);
}

function overall(
  scores: readonly SubjectScore[],
  options: { requireComplete: boolean },
): OverallResult {
  let obtained = 0;
  let possible = 0;
  let counted = 0;
  let pending = 0;
  for (const score of scores) {
    if (score.marks === null) {
      pending += 1;
      continue;
    }
    obtained += toCents(score.marks);
    possible += toCents(score.maximumMarks);
    counted += 1;
  }
  const complete = pending === 0 && counted > 0;
  const hasBasis = possible > 0 && (complete || !options.requireComplete);
  return {
    totalObtained: fromCents(obtained),
    totalPossible: fromCents(possible),
    percentage: hasBasis ? (obtained * 100) / possible : null,
    subjectsCounted: counted,
    pendingSubjects: pending,
    complete,
  };
}

/** Overall including CAPA subjects (only subjects flagged includeInOverall). */
export function calculateOverall(
  scores: readonly SubjectScore[],
  options: { requireComplete?: boolean } = {},
): OverallResult {
  return overall(
    scores.filter((score) => score.includeInOverall),
    { requireComplete: options.requireComplete ?? true },
  );
}

/** Overall excluding CAPA subjects from both obtained and possible marks. */
export function calculateOverallExcludingCapa(
  scores: readonly SubjectScore[],
  options: { requireComplete?: boolean } = {},
): OverallResult {
  return overall(
    scores.filter((score) => score.includeInOverall && !score.isCapa),
    { requireComplete: options.requireComplete ?? true },
  );
}
