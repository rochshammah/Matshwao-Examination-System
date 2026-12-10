/**
 * Validation of a single entered mark.
 *
 * The central rule: a BLANK is not a ZERO.
 *  - `null` means blank: not yet entered (or cleared). It is never stored as 0
 *    and never counts as a mark in progress or analysis.
 *  - `0` is a real mark. It is also what a student who missed the examination
 *    receives, so it must be accepted and kept distinct from blank.
 *
 * Marks are held as integer hundredths ("cents") so comparisons against the
 * configured maximum are exact.
 */

export type MarkRejectionCode =
  | "not_numeric"
  | "negative"
  | "too_many_decimals"
  | "exceeds_maximum";

export type ParsedMark =
  | { ok: true; marks: number | null; cents: number | null }
  | { ok: false; code: MarkRejectionCode; message: string };

export function toCents(value: number): number {
  return Math.round(value * 100);
}

export function fromCents(cents: number): number {
  return cents / 100;
}

/** Converts a database numeric (string | null) to a number, keeping null as null. */
export function numericToMarks(value: string | number | null): number | null {
  if (value === null || value === undefined) return null;
  return typeof value === "number" ? value : Number(value);
}

export function formatMarks(value: number | null): string {
  return value === null ? "blank" : String(value);
}

export function parseMark(input: unknown, maximumMarks: number): ParsedMark {
  if (input === null || input === undefined) {
    return { ok: true, marks: null, cents: null };
  }
  if (typeof input !== "number" || !Number.isFinite(input)) {
    return {
      ok: false,
      code: "not_numeric",
      message: "Enter a number. Leave the field empty if the mark is not entered yet.",
    };
  }
  if (input < 0) {
    return { ok: false, code: "negative", message: "A mark cannot be negative." };
  }
  const cents = toCents(input);
  if (Math.abs(input * 100 - cents) > 1e-6) {
    return {
      ok: false,
      code: "too_many_decimals",
      message: "Use at most two decimal places.",
    };
  }
  if (cents > toCents(maximumMarks)) {
    return {
      ok: false,
      code: "exceeds_maximum",
      message: `A mark cannot be more than the maximum of ${maximumMarks}.`,
    };
  }
  // `+ 0` normalises -0 to 0.
  return { ok: true, marks: fromCents(cents) + 0, cents: cents + 0 };
}
