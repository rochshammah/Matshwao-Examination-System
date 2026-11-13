export type AppRole =
  | "platform_admin"
  | "super_teacher"
  | "teacher"
  | "hod";

export type SchoolScope = {
  schoolId: string;
  role: Exclude<AppRole, "platform_admin">;
  isActive: boolean;
};

export function isPlatformAdmin(role: AppRole | null): boolean {
  return role === "platform_admin";
}

export function canAccessSchoolScope(
  role: AppRole | null,
  requestedSchoolId: string | null,
  accessibleSchoolIds: readonly string[],
): boolean {
  if (role === "platform_admin") return true;
  if (requestedSchoolId !== null) {
    return accessibleSchoolIds.includes(requestedSchoolId);
  }
  return accessibleSchoolIds.length > 0;
}

export function canManageSchoolScope(
  role: AppRole | null,
  schoolId: string,
  memberships: readonly SchoolScope[],
): boolean {
  if (role === "platform_admin") return true;
  return memberships.some(
    (membership) =>
      membership.schoolId === schoolId &&
      membership.role === "super_teacher" &&
      membership.isActive,
  );
}

export function isActiveStatus(status: string): boolean {
  return status === "active";
}
