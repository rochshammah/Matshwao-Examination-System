import { describe, expect, it } from "vitest";
import {
  normalizeStudentName,
  studentNameSimilarity,
} from "./studentMatching";

describe("student duplicate matching helpers", () => {
  it("normalizes accents, punctuation, and repeated whitespace", () => {
    expect(normalizeStudentName("  Kgaogelo   Mōtse! ")).toBe(
      "kgaogelo motse",
    );
  });

  it("scores exact and near-name matches above unrelated names", () => {
    expect(studentNameSimilarity("Neo Tlou", "NEO TLOU")).toBe(1);
    expect(studentNameSimilarity("Neo Tlou", "Neo Tloux")).toBeGreaterThan(
      0.52,
    );
    expect(
      studentNameSimilarity("Neo Tlou", "Kagiso Molefe"),
    ).toBeLessThan(0.34);
  });
});
