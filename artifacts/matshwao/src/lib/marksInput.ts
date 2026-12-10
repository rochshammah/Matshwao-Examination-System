/**
 * Parsing of what a teacher types into a marks cell.
 *
 * Mirrors the backend rules (the backend remains the authority):
 *  - empty text is BLANK (not yet entered). It is never turned into 0.
 *  - "0" is a real mark, including zero for a student who missed the exam.
 *  - marks are non-negative, numeric, at most two decimals, and not above the
 *    subject's configured maximum.
 */
export type ParsedInput =
  | { ok: true; marks: number | null }
  | { ok: false; message: string };

export function parseMarkText(raw: string, maximumMarks: number): ParsedInput {
  const text = raw.trim().replace(",", ".");
  if (text === "") return { ok: true, marks: null };
  if (/^-/.test(text)) return { ok: false, message: "A mark cannot be negative." };
  if (!/^(\d+(\.\d*)?|\.\d+)$/.test(text)) {
    return { ok: false, message: "Enter a number. Leave the field empty if the mark is not entered yet." };
  }
  const [, decimals = ""] = text.split(".");
  if (decimals.length > 2) return { ok: false, message: "Use at most two decimal places." };
  const value = Number(text);
  if (!Number.isFinite(value)) return { ok: false, message: "Enter a valid number." };
  if (Math.round(value * 100) > Math.round(maximumMarks * 100)) {
    return { ok: false, message: `A mark cannot be more than the maximum of ${maximumMarks}.` };
  }
  return { ok: true, marks: Math.round(value * 100) / 100 };
}

/** How a stored mark appears in the input: blank for null, "0" for zero. */
export function marksToText(marks: number | null): string {
  return marks === null ? "" : String(marks);
}
