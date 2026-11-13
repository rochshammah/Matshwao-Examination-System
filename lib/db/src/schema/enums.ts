import { pgEnum } from "drizzle-orm/pg-core";

export const accountStatusEnum = pgEnum("account_status", [
  "pending",
  "active",
  "suspended",
  "deactivated",
]);

export const platformRoleEnum = pgEnum("platform_role", ["platform_admin"]);

export const schoolRoleEnum = pgEnum("school_role", [
  "super_teacher",
  "teacher",
  "hod",
]);

export const schoolStatusEnum = pgEnum("school_status", ["active", "suspended"]);

export const invitationStatusEnum = pgEnum("invitation_status", [
  "pending",
  "accepted",
  "revoked",
]);
