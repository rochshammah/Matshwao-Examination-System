import { describe, expect, it } from "vitest";
import { numericToMarks, parseMark } from "./marksValidation";

describe("parseMark", () => {
  it("treats null as blank, never as zero", () => {
    expect(parseMark(null, 100)).toEqual({ ok: true, marks: null, cents: null });
    expect(parseMark(undefined, 100)).toEqual({ ok: true, marks: null, cents: null });
  });
  it("accepts zero as a real mark, distinct from blank", () => {
    const zero = parseMark(0, 100);
    expect(zero).toEqual({ ok: true, marks: 0, cents: 0 });
    expect(zero.ok && zero.marks).not.toBeNull();
    expect(parseMark(-0, 100)).toMatchObject({ ok: true, marks: 0 });
    expect(Object.is((parseMark(-0, 100) as { marks: number }).marks, 0)).toBe(true);
  });
  it("accepts marks up to and including the maximum", () => {
    expect(parseMark(100, 100)).toMatchObject({ ok: true, marks: 100 });
    expect(parseMark(37.5, 50)).toMatchObject({ ok: true, marks: 37.5 });
    expect(parseMark(0.29, 100)).toMatchObject({ ok: true, marks: 0.29 });
    expect(parseMark(12.34, 12.34)).toMatchObject({ ok: true, marks: 12.34 });
  });
  it("rejects marks above the configured maximum, using that subject's maximum", () => {
    expect(parseMark(100.01, 100)).toMatchObject({ ok: false, code: "exceeds_maximum" });
    expect(parseMark(51, 50)).toMatchObject({ ok: false, code: "exceeds_maximum" });
    expect(parseMark(51, 60)).toMatchObject({ ok: true });
  });
  it("rejects negative marks", () => {
    expect(parseMark(-1, 100)).toMatchObject({ ok: false, code: "negative" });
    expect(parseMark(-0.01, 100)).toMatchObject({ ok: false, code: "negative" });
  });
  it("rejects non-numeric input and values with more than two decimals", () => {
    for (const bad of ["", "abc", "12", true, {}, [], NaN, Infinity, -Infinity]) {
      expect(parseMark(bad, 100)).toMatchObject({ ok: false, code: "not_numeric" });
    }
    expect(parseMark(10.001, 100)).toMatchObject({ ok: false, code: "too_many_decimals" });
  });
});

describe("numericToMarks", () => {
  it("keeps NULL as NULL and 0 as 0", () => {
    expect(numericToMarks(null)).toBeNull();
    expect(numericToMarks("0.00")).toBe(0);
    expect(numericToMarks("72.50")).toBe(72.5);
  });
});
