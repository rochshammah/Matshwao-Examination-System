import { describe, expect, it } from "vitest";
import {
  decideMarkEntryAccess,
  formatSchoolDateTime,
  getExaminationPhase,
  parseSchoolDateTime,
  validateDeadlineChange,
  validateExaminationWindow,
} from "./examinationWindow";

const opensAt = new Date("2026-06-01T06:00:00Z"); // 08:00 in Gaborone
const closesAt = new Date("2026-06-12T14:30:00Z"); // 16:30 in Gaborone
const active = { status: "active" as const, markEntryOpensAt: opensAt, markEntryClosesAt: closesAt };

describe("getExaminationPhase", () => {
  it("is upcoming before the opening instant and open at it (inclusive)", () => {
    expect(getExaminationPhase(active, new Date(opensAt.getTime() - 1))).toBe("upcoming");
    expect(getExaminationPhase(active, opensAt)).toBe("open");
  });
  it("closes exactly at the closing instant (exclusive)", () => {
    expect(getExaminationPhase(active, new Date(closesAt.getTime() - 1))).toBe("open");
    expect(getExaminationPhase(active, closesAt)).toBe("closed");
    expect(getExaminationPhase(active, new Date(closesAt.getTime() + 86_400_000))).toBe("closed");
  });
  it("never accepts marks for draft, archived, or window-less examinations", () => {
    const during = new Date("2026-06-05T09:00:00Z");
    expect(getExaminationPhase({ ...active, status: "draft" }, during)).toBe("draft");
    expect(getExaminationPhase({ ...active, status: "archived" }, during)).toBe("archived");
    expect(getExaminationPhase({ ...active, markEntryClosesAt: null }, during)).toBe("draft");
  });
});

describe("decideMarkEntryAccess", () => {
  const base = { classParticipates: true, isAllocatedTeacher: true };
  it("allows the allocated teacher only while open", () => {
    expect(decideMarkEntryAccess({ ...base, phase: "open" }).allowed).toBe(true);
    const before = decideMarkEntryAccess({ ...base, phase: "upcoming" });
    const after = decideMarkEntryAccess({ ...base, phase: "closed" });
    expect(before).toMatchObject({ allowed: false, code: "not_yet_open" });
    expect(after).toMatchObject({ allowed: false, code: "closed" });
  });
  it("refuses draft and archived examinations", () => {
    for (const phase of ["draft", "archived"] as const) {
      expect(decideMarkEntryAccess({ ...base, phase })).toMatchObject({ allowed: false, code: "examination_not_active" });
    }
  });
  it("refuses teachers who are not allocated, or classes outside the examination, even while open", () => {
    expect(decideMarkEntryAccess({ ...base, isAllocatedTeacher: false, phase: "open" })).toMatchObject({ allowed: false, code: "not_allocated" });
    expect(decideMarkEntryAccess({ ...base, classParticipates: false, phase: "open" })).toMatchObject({ allowed: false, code: "class_not_in_examination" });
  });
});

describe("validateDeadlineChange", () => {
  const now = new Date("2026-06-10T08:00:00Z");
  const later = new Date("2026-06-20T14:30:00Z");
  const ok = { previousClosesAt: closesAt, newClosesAt: later, reason: "Marking delayed by assessments", now };

  it("accepts an extension while open and a reopening once closed", () => {
    expect(validateDeadlineChange({ ...ok, kind: "extension", phase: "open" })).toBeNull();
    expect(validateDeadlineChange({ ...ok, kind: "reopening", phase: "closed", now: new Date("2026-06-13T08:00:00Z") })).toBeNull();
  });
  it("requires a meaningful reason", () => {
    expect(validateDeadlineChange({ ...ok, kind: "extension", phase: "open", reason: "  ok " })).toMatch(/reason/);
    expect(validateDeadlineChange({ ...ok, kind: "extension", phase: "open", reason: "" })).toMatch(/reason/);
  });
  it("rejects the wrong operation for the phase", () => {
    expect(validateDeadlineChange({ ...ok, kind: "extension", phase: "closed" })).toMatch(/Reopen/);
    expect(validateDeadlineChange({ ...ok, kind: "reopening", phase: "open" })).toMatch(/closed examination/);
    expect(validateDeadlineChange({ ...ok, kind: "extension", phase: "draft" })).toMatch(/Activate/);
    expect(validateDeadlineChange({ ...ok, kind: "reopening", phase: "archived" })).toMatch(/archived/);
  });
  it("requires a future deadline later than the current one", () => {
    expect(validateDeadlineChange({ ...ok, kind: "extension", phase: "open", newClosesAt: closesAt })).toMatch(/later/);
    expect(validateDeadlineChange({ ...ok, kind: "extension", phase: "open", newClosesAt: new Date("2026-06-11T00:00:00Z"), previousClosesAt: new Date("2026-06-09T00:00:00Z"), now: new Date("2026-06-12T00:00:00Z") })).toMatch(/future/);
  });
});

describe("validateExaminationWindow", () => {
  it("requires closing after opening", () => {
    expect(validateExaminationWindow(opensAt, closesAt)).toBeNull();
    expect(validateExaminationWindow(closesAt, opensAt)).toMatch(/after/);
    expect(validateExaminationWindow(opensAt, opensAt)).toMatch(/after/);
  });
});

describe("Africa/Gaborone time handling", () => {
  it("reads zone-less input as Gaborone wall-clock time (UTC+2)", () => {
    expect(parseSchoolDateTime("2026-06-12T16:30")?.toISOString()).toBe("2026-06-12T14:30:00.000Z");
    expect(parseSchoolDateTime("2026-01-01T00:00")?.toISOString()).toBe("2025-12-31T22:00:00.000Z");
  });
  it("treats explicit offsets as exact instants", () => {
    expect(parseSchoolDateTime("2026-06-12T14:30:00Z")?.toISOString()).toBe("2026-06-12T14:30:00.000Z");
    expect(parseSchoolDateTime("2026-06-12T16:30:00+02:00")?.toISOString()).toBe("2026-06-12T14:30:00.000Z");
  });
  it("rejects impossible dates and times", () => {
    for (const bad of ["2026-02-30T10:00", "2026-13-01T10:00", "2026-06-01T24:30", "not a date", "2026-06-01"]) {
      expect(parseSchoolDateTime(bad)).toBeNull();
    }
  });
  it("round-trips through the formatter", () => {
    expect(formatSchoolDateTime(new Date("2026-06-12T14:30:00Z"))).toBe("2026-06-12 16:30");
  });
});
