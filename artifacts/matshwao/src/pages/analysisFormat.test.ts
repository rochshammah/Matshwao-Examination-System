import { describe, expect, it } from "vitest";
import { band, dash, num, parseScopeKey, pct, scopeKey, signed } from "./analysisFormat";

describe("analysis formatting", () => {
  it("shows missing values as a dash, never as zero", () => {
    expect(pct(null)).toBe(dash);
    expect(pct(undefined)).toBe(dash);
    expect(num(null)).toBe(dash);
    expect(signed(null)).toBe(dash);
    expect(band({ count: 0, percent: null }, 0)).toBe(dash);
  });
  it("shows a genuine zero as 0", () => {
    expect(pct(0)).toBe("0.0%");
    expect(num(0)).toBe("0");
    expect(signed(0)).toBe("0.0");
    expect(band({ count: 0, percent: 0 }, 5)).toBe("0.0% (0/5)");
  });
  it("shows percentages with the number of students they are based on", () => {
    expect(band({ count: 3, percent: (3 / 7) * 100 }, 7)).toBe("42.9% (3/7)");
    expect(pct(52.5)).toBe("52.5%");
    expect(num(72.5)).toBe("72.5");
    expect(num(90)).toBe("90");
  });
  it("signs changes", () => {
    expect(signed(2.34)).toBe("+2.3");
    expect(signed(-4.56)).toBe("-4.6");
  });
  it("round-trips scope keys", () => {
    expect(parseScopeKey(scopeKey({ level: "school", id: null }))).toEqual({ level: "school", id: null });
    expect(parseScopeKey(scopeKey({ level: "class", id: "abc-123" }))).toEqual({ level: "class", id: "abc-123" });
  });
});
