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

export const academicYearStatusEnum = pgEnum("academic_year_status", [
  "active",
  "closed",
]);

export const gradeCodeEnum = pgEnum("grade_code", [
  "A",
  "B",
  "C",
  "D",
  "E",
  "F",
  "G",
  "H",
  "I",
  "J",
  "K",
  "L",
  "M",
  "N",
  "O",
  "P",
  "Q",
  "R",
  "S",
  "T",
  "U",
]);

export const studentGenderEnum = pgEnum("student_gender", [
  "female",
  "male",
  "other",
  "not_specified",
]);

export const studentStatusEnum = pgEnum("student_status", [
  "active",
  "inactive",
  "transferred_out",
  "withdrawn",
  "completed",
]);

export const enrollmentStatusEnum = pgEnum("enrollment_status", [
  "active",
  "completed",
  "transferred_out",
  "withdrawn",
]);

export const enrollmentProgressionEnum = pgEnum("enrollment_progression", [
  "initial",
  "promoted",
  "repeated",
]);

export const invitationStatusEnum = pgEnum("invitation_status", [
  "pending",
  "accepted",
  "revoked",
]);

export const examinationStatusEnum = pgEnum("examination_status", [
  "draft",
  "active",
  "archived",
]);

export const deadlineChangeKindEnum = pgEnum("deadline_change_kind", [
  "extension",
  "reopening",
]);

export const markAuditActionEnum = pgEnum("mark_audit_action", [
  "created",
  "updated",
  "cleared",
]);

export const alertMetricEnum = pgEnum("alert_metric", [
  "subject_average",
  "subject_ab_percent",
  "subject_abc_percent",
  "subject_deu_percent",
  "overall_average",
  "overall_average_excluding_capa",
]);

export const alertDirectionEnum = pgEnum("alert_direction", ["below", "above"]);
export const alertLevelEnum = pgEnum("alert_level", ["class", "standard", "department", "school"]);
export const alertSeverityEnum = pgEnum("alert_severity", ["warning", "critical"]);
