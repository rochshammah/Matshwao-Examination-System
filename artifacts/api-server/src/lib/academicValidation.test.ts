import { describe, expect, it } from "vitest";
import {
  GRADE_CODES,
  validateAcademicYearDates,
  validateGradeBoundaries,
  validateSubjectStandardSettings,
} from "./academicValidation";

const validBoundaries = GRADE_CODES.map((grade, index) => ({
  grade,
  minimumPercent: 100 - index * 5,
}));

describe("academic configuration validation", () => {
  it("accepts a complete A–U scale that covers 0–100 without gaps", () => {
    expect(validateGradeBoundaries(validBoundaries)).toBeNull();
  });

  it("rejects missing, duplicated, overlapping, or incomplete grade ranges", () => {
    expect(validateGradeBoundaries(validBoundaries.slice(0, -1))).toContain(
      "every grade",
    );
    expect(
      validateGradeBoundaries([
        ...validBoundaries.slice(0, 4),
        { grade: "D", minimumPercent: 80 },
        ...validBoundaries.slice(5),
      ]),
    ).toContain("exactly once");
    expect(
      validateGradeBoundaries(
        validBoundaries.map((boundary, index) =>
          index === 4
            ? { ...boundary, minimumPercent: validBoundaries[3].minimumPercent }
            : boundary,
        ),
      ),
    ).toContain("non-overlapping");
    expect(
      validateGradeBoundaries(
        validBoundaries.map((boundary, index) =>
          index === 20 ? { ...boundary, minimumPercent: 1 } : boundary,
        ),
      ),
    ).toContain("U must start at 0%");
  });

  it("rejects invalid year dates and accepts a real increasing date range", () => {
    expect(validateAcademicYearDates("2027-01-01", "2027-12-31")).toBeNull();
    expect(validateAcademicYearDates("2027-02-29", "2027-12-31")).toContain(
      "valid start and end dates",
    );
    expect(validateAcademicYearDates("2027-06-01", "2027-06-01")).toContain(
      "later than the start date",
    );
  });

  it("allows subject marks to differ by standard and rejects invalid assignments", () => {
    expect(
      validateSubjectStandardSettings([
        { standardId: "standard-1", maximumMarks: 20 },
        { standardId: "standard-7", maximumMarks: 80 },
      ]),
    ).toBeNull();
    expect(
      validateSubjectStandardSettings([
        { standardId: "standard-1", maximumMarks: 20 },
        { standardId: "standard-1", maximumMarks: 80 },
      ]),
    ).toContain("only be assigned once");
    expect(
      validateSubjectStandardSettings([
        { standardId: "standard-1", maximumMarks: 0 },
      ]),
    ).toContain("greater than 0");
  });
});
