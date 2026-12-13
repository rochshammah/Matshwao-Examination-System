# Matshwao — Database Schema

Matshwao uses PostgreSQL and Drizzle ORM. UUIDs are primary keys. Timestamps are stored with timezone information. Use schema changes additively and preserve existing production data.

## Tables

### `schools`

- `id` UUID primary key
- `name`, `slug` (unique), `status` (`active` or `suspended`)
- `timezone` (defaults to `Africa/Gaborone`)
- `created_at`, `updated_at`

### `users`

- `id` UUID primary key
- `clerk_user_id` unique provider identity; invitation-only pending records use a non-authenticated placeholder until the verified Clerk account signs in
- `email` unique and normalized to lowercase
- `full_name`
- `status` (`pending`, `active`, `suspended`, `deactivated`)
- nullable `platform_role` (`platform_admin`)
- nullable `email_verified_at`, `last_seen_at`
- `created_at`, `updated_at`

### `school_memberships`

- `id` UUID primary key
- `user_id` references `users`
- `school_id` references `schools`
- `role` (`super_teacher`, `teacher`, `hod`)
- `is_active`
- unique `(user_id, school_id)`
- indexes on `school_id` and `user_id`

### `school_settings`

- `id` UUID primary key
- unique `school_id` references `schools`
- `timezone`
- JSONB `preferences`
- `created_at`, `updated_at`

### `school_invitations`

- `id` UUID primary key
- `school_id` references `schools`
- `invited_by_user_id` references `users`
- normalized recipient `email`, `full_name`, and school `role`
- `status` (`pending`, `accepted`, `revoked`)
- nullable `clerk_invitation_id`
- `created_at`, nullable `accepted_at`
- indexes on `(email, school_id)` and `status`

### `audit_logs`

- `id` UUID primary key
- nullable `actor_user_id` references `users`
- nullable `school_id` references `schools` (null only for authorized platform-wide events)
- `action`, `target_type`, nullable `target_id`, nullable `target_name`
- JSONB `metadata`
- `created_at`
- indexes on `(school_id, created_at)` and `(actor_user_id, created_at)`

### `notifications`

- `id` UUID primary key
- `user_id` references `users`
- `title`, `body`, nullable `read_at`
- `created_at`
- index on `(user_id, created_at)`

## Academic configuration (Phase 2)

### `school_departments`

- School-owned Infant, Middle, and Upper departments, with their standard ranges
- Optional `head_of_department_user_id` assigned to an active HOD membership through the API
- Unique department names per school

### `school_standards` and `school_classes`

- One Standard 1–7 record per school, assigned to a department in the same school
- Each standard has A, B, and C class records; classes start inactive and can be activated per school
- School scoping is derived through each class's standard

### `academic_years`

- School-owned name, start date, end date, and `active` or `closed` status
- Date range must be valid; a partial unique index permits at most one active year per school
- Closed years remain available as historical records

### `school_subjects` and `subject_standard_settings`

- School-specific subject name, optional code, active status, CAPA flag, and overall-result flag
- Each subject can be assigned to one or more standards with a maximum mark per standard
- The API verifies that assigned subjects and standards belong to the same school before saving; school-owned records retain foreign keys to their referenced entities

### `school_grade_boundaries`

- One configurable minimum percentage per grade A–U for each school
- API validation requires all 21 grades in descending order, ending at U = 0%, without overlapping ranges

### `examinations` and `examination_configuration_snapshots`

- Examination records belong to a school and one of its academic years
- An immutable JSONB snapshot stores the configured subject maxima, CAPA and overall settings, and A–U grade thresholds used when an examination is created
- Exam-specific subject overrides are captured in that snapshot; later school configuration changes do not rewrite it

## Student profiles and annual lifecycle (Phase 3)

### `students` and `student_number_counters`

- `students` stores a permanent, school-scoped profile: a unique student number, full name, gender, optional date of birth and guardian details, lifecycle status, creator, and timestamps.
- Student numbers are unique case-insensitively within a school. When one is not supplied, a locked per-school counter reserves the next `STU-######` number.
- Duplicate checks compare names, student numbers, and available dates of birth within the selected school. Possible matches are shown for review; profiles are never merged automatically.
- Student profiles are not deleted through ordinary student management.

### `student_enrollments`

- Each record links one student to one school, academic year, standard, and class, with enrolment date, status, progression type, creator, and optional notes.
- A unique `(school_id, student_id, academic_year_id)` index allows at most one annual enrolment per student.
- Promotion and repetition create a new enrolment and complete the previous enrolment; past enrolments remain available as history.
- The API validates that each academic year, standard, and class belongs to the selected school. Related tables retain regular foreign keys; school ownership is checked in the server write path.

### `student_class_transfers`

- An append-only history of same-standard class changes, including previous and new classes, effective date, academic year, optional reason, and responsible user.
- The current class is reflected on the annual enrolment; the transfer row preserves the prior placement.

### `student_exam_results` and `examination_teacher_allocations`

- Student examination results retain links to the student, annual enrolment, examination, subject, academic year, marks, and grade for historical display.
- `examination_teacher_allocations` is described under Phase 4. Marks-entry workflows are not part of Phase 3 or Phase 4.

## Examination management (Phase 4)

### `examinations` (extended)

- Added: `description`, `status` (`draft`, `active`, `archived`; default `draft`), `mark_entry_opens_at`, `mark_entry_closes_at` (timestamptz, nullable only for pre-Phase-4 rows), JSONB `settings` (`deadlineReminderHours`), `results_published_at`, `results_published_by_user_id`, `created_by_user_id`, `updated_at`.
- Check constraint: opening time is before closing time. Unique `(school_id, academic_year_id, lower(name))`.
- The mark-entry phase (`upcoming`, `open`, `closed`) is never stored; it is derived from `status`, the window and the current time.
- `results_published_at` controls result and report visibility and is independent of the window.

### `examination_classes` and `examination_subjects`

- Participating classes and subjects, unique per examination. Participating standards are derived from the classes. Both cascade when the examination is removed.

### `examination_teacher_allocations` (changed)

- Unique index changed from `(examination_id, class_id, teacher_user_id)` to `(examination_id, class_id)`: one teacher per class per examination. Added `updated_at` and a `(teacher_user_id, examination_id)` index.
- Allocations are per class; there is no subject column.

### `examination_deadline_changes`

- Append-only: `kind` (`extension` or `reopening`), `previous_closes_at`, `new_closes_at`, `reason`, `changed_by_user_id`, `created_at`.

### `examination_notification_events`

- Idempotency ledger for time-driven notifications, unique `(examination_id, event_key)`. The key embeds the opening or closing timestamp, e.g. `closed:2026-06-12T14:30:00.000Z`.

### `notifications` (extended)

- Added nullable `kind` and `examination_id` (references `examinations`, cascade) so a notification can link to its examination.

## Online marks entry and audit (Phase 5)

### `student_exam_results` (changed)

- `marks_awarded` is now **nullable**: `NULL` is a blank mark, `0` is an entered zero. Existing rows are unaffected.
- Added `class_id` (class the mark was entered for), `version` (integer, starts at 1, incremented on every change; the concurrency token), `updated_at` and `updated_by_user_id`.
- `grade` is populated at save time from the examination's grading snapshot; it is `NULL` for a blank mark.
- Unique `(examination_id, enrollment_id, subject_id)` is unchanged and is what makes concurrent first-time saves safe.

### `examination_mark_audits`

- Append-only: `school_id`, `examination_id`, `class_id`, `student_id`, `enrollment_id`, `subject_id`, `result_id`, `action` (`created`, `updated`, `cleared`), `previous_marks`, `new_marks` (both nullable: `NULL` means blank), `maximum_marks`, `previous_version`, `new_version`, `changed_by_user_id`, `created_at`. All foreign keys are `RESTRICT`, so audited records cannot be removed from under the trail.

### Audit immutability

- Triggers on `audit_logs` and `examination_mark_audits` reject `UPDATE`, `DELETE` and `TRUNCATE` (function `matshwao_protect_audit_records`). They are not part of the Drizzle schema, so `drizzle-kit push` does not create them; the API installs them idempotently at start-up (`installAuditProtection` in `lib/db/src/audit-protection.ts`).
- Maintenance and automated test clean-up use `withAuditMaintenance`, which sets `app.audit_maintenance = 'on'` for one transaction.
- Consequence: schools, users and examinations that have audit records cannot be deleted, which is intended.

## Academic analysis (Phase 6)

### `school_analysis_settings`

- One row per school (unique `school_id`): JSONB `grade_groups` with the grades in the AB, ABC and DEU bands, `updated_by_user_id`, `updated_at`. A school with no row uses the initial definitions (A,B / A,B,C / D,E,U), which live in code, not in data.

### `performance_alert_rules`

- `name`, `metric` (`subject_average`, `subject_ab_percent`, `subject_abc_percent`, `subject_deu_percent`, `overall_average`, `overall_average_excluding_capa`), `direction` (`below`, `above`), `threshold` (percentage), `level` (`class`, `standard`, `department`, `school`), optional `subject_id`, `minimum_assessed`, `severity`, `is_active`. No rules are seeded.

### Examination configuration snapshot (extended)

- `examination_configuration_snapshots.configuration` gains an optional `standardDepartments` list (standard to department at creation). It is written for new examinations only; older snapshots lack it and department analysis for them falls back to the current setup, which the report states.
- No analysis results are stored. Everything is calculated from the snapshot and the stored marks, so there is nothing to go stale.

## Authentication sessions

Clerk owns password storage, email verification, reset flows, and browser sessions. Matshwao does not store passwords or duplicate Clerk sessions in PostgreSQL.

## Tenant isolation

Memberships and school-owned tables use foreign keys. API queries scope ordinary users through active memberships and active schools. Platform-wide access is granted only to users with the backend-verified `platform_admin` role.

