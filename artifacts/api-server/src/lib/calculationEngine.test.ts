import { describe, expect, it } from "vitest";
import {
  calculateOverall,
  calculateOverallExcludingCapa,
  gradeForMarks,
  gradeForPercentage,
  percentageOf,
  type GradeBoundary,
  type SubjectScore,
} from "./calculationEngine";

const subject = (id: string, marks: number | null, maximumMarks: number, extra: Partial<SubjectScore> = {}): SubjectScore => ({
  subjectId: id, marks, maximumMarks, isCapa: false, includeInOverall: true, ...extra,
});

describe("percentageOf", () => {
  it("uses each subject's own configured maximum", () => {
    expect(percentageOf(40, 50)).toBe(80);
    expect(percentageOf(40, 100)).toBe(40);
    expect(percentageOf(30, 60)).toBe(50);
  });
  it("is exact for values that suffer floating-point error", () => {
    expect(percentageOf(0.7, 1)).toBe(70);
    expect(percentageOf(29, 100)).toBe(29);
    expect(percentageOf(8, 10)).toBe(80);
  });
  it("gives 0 for an entered zero and has no result for a zero maximum", () => {
    expect(percentageOf(0, 100)).toBe(0);
    expect(percentageOf(5, 0)).toBeNull();
  });
});

describe("grades", () => {
  const boundaries: GradeBoundary[] = [
    { grade: "A", minimumPercent: 80 }, { grade: "B", minimumPercent: 65 },
    { grade: "C", minimumPercent: 50 }, { grade: "U", minimumPercent: 0 },
  ];
  it("awards the highest grade reached, inclusive of the boundary", () => {
    expect(gradeForPercentage(80, boundaries)).toBe("A");
    expect(gradeForPercentage(79.99, boundaries)).toBe("B");
    expect(gradeForPercentage(0, boundaries)).toBe("U");
  });
  it("grades a zero mark but never a blank", () => {
    expect(gradeForMarks(0, 100, boundaries)).toBe("U");
    expect(gradeForMarks(null, 100, boundaries)).toBeNull();
    expect(gradeForMarks(40, 50, boundaries)).toBe("A");
  });
});

describe("overall percentage", () => {
  const scores: SubjectScore[] = [
    subject("english", 60, 100),
    subject("maths", 45, 50),
    subject("capa", 18, 20, { isCapa: true }),
  ];
  it("is total obtained over total possible, with configured maxima", () => {
    const result = calculateOverall(scores);
    expect(result.totalObtained).toBe(123);
    expect(result.totalPossible).toBe(170);
    expect(result.percentage).toBeCloseTo((123 / 170) * 100, 10);
  });
  it("excludes CAPA from both the marks obtained and the maximum possible", () => {
    const result = calculateOverallExcludingCapa(scores);
    expect(result.totalObtained).toBe(105);
    expect(result.totalPossible).toBe(150);
    expect(result.percentage).toBeCloseTo(70, 10);
    expect(result.subjectsCounted).toBe(2);
  });
  it("leaves out subjects not included in the overall", () => {
    const result = calculateOverall([...scores, subject("pe", 10, 10, { includeInOverall: false })]);
    expect(result.totalPossible).toBe(170);
  });
  it("counts an entered zero as zero marks but a blank as nothing", () => {
    const withZero = calculateOverall([subject("a", 0, 100), subject("b", 50, 100)]);
    expect(withZero.totalObtained).toBe(50);
    expect(withZero.totalPossible).toBe(200);
    expect(withZero.percentage).toBe(25);
    expect(withZero.complete).toBe(true);

    const withBlank = calculateOverall([subject("a", null, 100), subject("b", 50, 100)]);
    expect(withBlank.pendingSubjects).toBe(1);
    expect(withBlank.complete).toBe(false);
    // A pending subject is not silently treated as a zero.
    expect(withBlank.percentage).toBeNull();
    const partial = calculateOverall([subject("a", null, 100), subject("b", 50, 100)], { requireComplete: false });
    expect(partial.totalPossible).toBe(100);
    expect(partial.percentage).toBe(50);
  });
  it("has no percentage when nothing is entered", () => {
    expect(calculateOverall([subject("a", null, 100)], { requireComplete: false }).percentage).toBeNull();
    expect(calculateOverall([]).percentage).toBeNull();
  });
});
