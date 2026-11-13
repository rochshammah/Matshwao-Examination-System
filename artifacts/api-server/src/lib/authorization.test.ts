import { describe, expect, it } from "vitest";
import {
  canAccessSchoolScope,
  canManageSchoolScope,
  isActiveStatus,
} from "./authorization";

describe("school authorization", () => {
  it("allows platform administrators to access cross-school records", () => {
    expect(
      canAccessSchoolScope("platform_admin", "school-b", ["school-a"]),
    ).toBe(true);
  });

  it("does not let school users select an unrelated school", () => {
    expect(canAccessSchoolScope("super_teacher", "school-b", ["school-a"])).toBe(
      false,
    );
  });

  it("denies access when a user has no school memberships", () => {
    expect(canAccessSchoolScope("teacher", null, [])).toBe(false);
  });

  it("allows a super teacher to manage only their active school membership", () => {
    const memberships = [
      { schoolId: "school-a", role: "super_teacher" as const, isActive: true },
      { schoolId: "school-b", role: "super_teacher" as const, isActive: false },
    ];

    expect(canManageSchoolScope(null, "school-a", memberships)).toBe(true);
    expect(canManageSchoolScope(null, "school-b", memberships)).toBe(false);
  });

  it("does not let teachers or HODs manage school membership", () => {
    expect(
      canManageSchoolScope(null, "school-a", [
        { schoolId: "school-a", role: "teacher", isActive: true },
        { schoolId: "school-a", role: "hod", isActive: true },
      ]),
    ).toBe(false);
  });

  it("treats only active accounts as authorized", () => {
    expect(isActiveStatus("active")).toBe(true);
    expect(isActiveStatus("pending")).toBe(false);
    expect(isActiveStatus("suspended")).toBe(false);
    expect(isActiveStatus("deactivated")).toBe(false);
  });
});
