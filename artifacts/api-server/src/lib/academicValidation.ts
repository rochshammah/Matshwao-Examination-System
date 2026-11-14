export const GRADE_CODES = [
  "A",
  "B",
  "C",
  "D",
  "E",
  "F",
  "G",
  "H",
  "I",
  "J",
  "K",
  "L",
  "M",
  "N",
  "O",
  "P",
  "Q",
  "R",
  "S",
  "T",
  "U",
] as const;

export type GradeBoundaryInput = {
  grade: string;
  minimumPercent: number;
};

export function validateGradeBoundaries(
  boundaries: readonly GradeBoundaryInput[],
): string | null {
  if (boundaries.length !== GRADE_CODES.length) {
    return "Enter a minimum percentage for every grade from A through U.";
  }

  for (let index = 0; index < GRADE_CODES.length; index += 1) {
    const boundary = boundaries[index];
    if (boundary.grade !== GRADE_CODES[index]) {
      return "Grade boundaries must include each grade from A through U exactly once.";
    }
    if (
      !Number.isFinite(boundary.minimumPercent) ||
      boundary.minimumPercent < 0 ||
      boundary.minimumPercent > 100 ||
      Math.round(boundary.minimumPercent * 100) !==
        boundary.minimumPercent * 100
    ) {
      return `Grade ${boundary.grade} must use a percentage from 0 to 100 with at most two decimal places.`;
    }
    if (index > 0 && boundary.minimumPercent >= boundaries[index - 1].minimumPercent) {
      return "Each lower grade must start below the grade above it. This keeps ranges complete and non-overlapping.";
    }
  }

  if (boundaries[GRADE_CODES.length - 1].minimumPercent !== 0) {
    return "Grade U must start at 0% so the grading scale covers every result.";
  }
  return null;
}

function isRealIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return (
    Number.isFinite(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}

export function validateAcademicYearDates(
  startsOn: string,
  endsOn: string,
): string | null {
  if (!isRealIsoDate(startsOn) || !isRealIsoDate(endsOn)) {
    return "Enter valid start and end dates.";
  }
  if (startsOn >= endsOn) {
    return "The end date must be later than the start date.";
  }
  return null;
}

export type SubjectStandardInput = {
  standardId: string;
  maximumMarks: number;
};

export function validateSubjectStandardSettings(
  settings: readonly SubjectStandardInput[],
): string | null {
  const seen = new Set<string>();
  for (const setting of settings) {
    if (seen.has(setting.standardId)) {
      return "A standard can only be assigned once to a subject.";
    }
    seen.add(setting.standardId);
    if (
      !Number.isFinite(setting.maximumMarks) ||
      setting.maximumMarks <= 0 ||
      setting.maximumMarks > 999_999.99 ||
      Math.round(setting.maximumMarks * 100) !== setting.maximumMarks * 100
    ) {
      return "Maximum marks must be greater than 0 and use at most two decimal places.";
    }
  }
  return null;
}
