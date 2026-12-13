# Matshwao — API Documentation

Base path: `/api`. The browser uses Clerk's same-origin session cookie. All authenticated routes validate identity and application roles on the server. State-changing operations and identity bootstrap requests require a same-origin request.

| Method | Endpoint | Permission | Purpose |
| --- | --- | --- | --- |
| `GET` | `/healthz` | Public | Service health |
| `GET` | `/auth/me` | Signed in | Return the signed-in Matshwao user and memberships; provision a verified first-time identity as pending if needed |
| `POST` | `/auth/claim-initial-admin` | Signed in, configured verified email | Claim the first platform administrator role |
| `GET` | `/dashboard/summary` | Active account | Return dashboard counts within the user's school scope |
| `GET` | `/dashboard/activity` | Active account | Return audit activity within the user's school scope |
| `GET` | `/schools` | Active account | List schools the user may access; platform administrators can list all |
| `POST` | `/schools` | Platform administrator | Create a school and its settings |
| `PATCH` | `/schools/{schoolId}/status` | Platform administrator | Suspend or reactivate a school |
| `POST` | `/schools/{schoolId}/members` | Platform administrator or that school's Super Teacher | Invite a new member or add a verified existing user to the school |
| `GET` | `/users` | Platform administrator or Super Teacher | Search users within permitted school scope |
| `PATCH` | `/users/{userId}/status` | Platform administrator | Activate, suspend, or deactivate an account |
| `PATCH` | `/schools/{schoolId}/members/{userId}/status` | Platform administrator or that school's Super Teacher | Activate or deactivate teacher access; Super Teachers can manage teacher memberships only |
| `GET` | `/notifications` | Active account | List the signed-in user's notifications, optionally unread-only |
| `PATCH` | `/notifications/{notificationId}/read` | Notification owner | Mark a notification as read |
| `GET` | `/students` | Active school member or platform administrator | Search permanent student profiles by name or student number; optionally scope to an academic year or status |
| `POST` | `/schools/{schoolId}/student-duplicate-check` | Platform administrator or that school's Super Teacher | Check same-school possible matches before creating a profile |
| `POST` | `/schools/{schoolId}/students` | Platform administrator or that school's Super Teacher | Create a permanent profile and its first annual enrolment; possible matches require explicit review |
| `GET` | `/schools/{schoolId}/students/{studentId}` | Active school member or platform administrator | Read enrolments, transfer history, and recorded exam results |
| `PATCH` | `/schools/{schoolId}/students/{studentId}` | Platform administrator or that school's Super Teacher | Update profile details without deleting or rewriting history |
| `POST` | `/schools/{schoolId}/students/{studentId}/transfers` | Platform administrator or that school's Super Teacher | Change class within the current standard and record transfer history |
| `GET` | `/promotion-preview` | Platform administrator or that school's Super Teacher | Preview eligible students and available destination classes |
| `POST` | `/schools/{schoolId}/promotions` | Platform administrator or that school's Super Teacher | Confirm selected promotions, repetitions, completion, withdrawal, or transfer-out outcomes |
| `GET` | `/academic/schools/{schoolId}/configuration` | Active school member or platform administrator | Read departments, HOD options, standards/classes, academic years, subjects, and grading settings |
| `PATCH` | `/academic/schools/{schoolId}/departments/{departmentId}` | Platform administrator or that school's Super Teacher | Assign or clear a department HOD |
| `PATCH` | `/academic/schools/{schoolId}/classes/{classId}` | Platform administrator or that school's Super Teacher | Activate or deactivate a school class |
| `POST` | `/academic/schools/{schoolId}/academic-years` | Platform administrator or that school's Super Teacher | Create an academic year |
| `PATCH` | `/academic/schools/{schoolId}/academic-years/{academicYearId}` | Platform administrator or that school's Super Teacher | Edit an academic year or set it active/closed |
| `POST` | `/academic/schools/{schoolId}/subjects` | Platform administrator or that school's Super Teacher | Create a subject with standard assignments and maximum marks |
| `PATCH` | `/academic/schools/{schoolId}/subjects/{subjectId}` | Platform administrator or that school's Super Teacher | Edit, activate, or deactivate a subject and its standard settings |
| `PUT` | `/academic/schools/{schoolId}/grade-boundaries` | Platform administrator or that school's Super Teacher | Save the school's complete A–U grading scale |
| `GET` | `/schools/{schoolId}/examinations` | Active school member or platform administrator | List examinations. Super Teachers/HODs see all; a teacher sees only examinations they are allocated to, limited to their own classes |
| `POST` | `/schools/{schoolId}/examinations` | Platform administrator or that school's Super Teacher | Create a draft examination with academic year, description, mark-entry window, participating classes and subjects, and settings |
| `GET` | `/schools/{schoolId}/examinations/{examinationId}` | Active school member (teachers: only if allocated) | Examination with classes, allocations, progress, participating subjects, and deadline history (history is hidden from teachers) |
| `PATCH` | `/schools/{schoolId}/examinations/{examinationId}` | Platform administrator or that school's Super Teacher | Edit name, description, settings; the window only before mark entry opens; participation only while draft |
| `PUT` | `/schools/{schoolId}/examinations/{examinationId}/status` | Platform administrator or that school's Super Teacher | Activate, return to draft (before opening), or archive |
| `POST` | `/schools/{schoolId}/examinations/{examinationId}/deadline-extensions` | Platform administrator or that school's Super Teacher | Extend the deadline of an upcoming/open examination. Reason required |
| `POST` | `/schools/{schoolId}/examinations/{examinationId}/reopenings` | Platform administrator or that school's Super Teacher | Reopen a closed examination with a new future deadline. Reason required |
| `PUT` | `/schools/{schoolId}/examinations/{examinationId}/results-visibility` | Platform administrator or that school's Super Teacher | Publish or hide results and analytical reports. Independent of mark-entry locking |
| `GET` | `/schools/{schoolId}/examinations/{examinationId}/allocations` | Active school member (teachers: only their own) | Every participating class with its allocated teacher and progress |
| `POST` | `/schools/{schoolId}/examinations/{examinationId}/allocations` | Platform administrator or that school's Super Teacher | Allocate one teacher to one or more classes (atomic) |
| `PATCH` | `/schools/{schoolId}/examinations/{examinationId}/allocations/{allocationId}` | Platform administrator or that school's Super Teacher | Hand a class to a different teacher |
| `DELETE` | `/schools/{schoolId}/examinations/{examinationId}/allocations/{allocationId}` | Platform administrator or that school's Super Teacher | Remove an allocation |
| `GET` | `/schools/{schoolId}/examinations/{examinationId}/classes/{classId}/mark-entry-access` | Active school member | The server-side decision every mark-writing request must pass: `200` only for the allocated teacher during the open window; otherwise `403` with a `code` |
| `GET` | `/schools/{schoolId}/examination-monitoring` | Active school member (teachers: own examinations) | Examinations grouped into `active`, `upcoming`, `closed`, `drafts` with windows, teachers, classes, and mark-entry progress |
| `GET` | `/schools/{schoolId}/teacher-dashboard` | Active school member | The signed-in teacher's allocated examinations and classes only, with mark-entry window, class and subject progress, outstanding marks, and recent examination notifications |
| `GET` | `/schools/{schoolId}/examinations/{examinationId}/classes/{classId}/marks-sheet` | Allocated teacher (editable when open); Super Teacher, HOD, platform administrator (read-only) | Students enrolled in the class, the subjects configured for it (with maximum marks), and stored marks with versions. Teachers not allocated to the class receive `403` |
| `PUT` | `/schools/{schoolId}/examinations/{examinationId}/classes/{classId}/subjects/{subjectId}/marks` | Allocated teacher, inside the open window only | Save marks for one subject. Each entry is validated and saved independently and receives its own outcome (`saved`, `unchanged`, `conflict`, `rejected`) |
| `GET` | `/schools/{schoolId}/examinations/{examinationId}/classes/{classId}/mark-audit` | Platform administrator or that school's Super Teacher | Newest-first history (up to 500) of every mark creation, change and clearing for the class |
| `GET` | `/schools/{schoolId}/examinations/{examinationId}/analysis-scopes` | Active school member | The classes, standards, departments and school-wide scopes the caller may analyse, plus the examination's subjects. Non-managers get none until results are published |
| `POST` | `/schools/{schoolId}/examinations/{examinationId}/analysis` | Super Teacher / platform administrator (any scope); head of department (own department); allocated teacher (own class). Non-managers only after publication | Subject, overall, gender, grade-distribution and completeness analysis for a class, standard, department or the whole school. A read-only query sent as POST because it takes a body |
| `POST` | `/schools/{schoolId}/examinations/{examinationId}/rankings` | As above | Overall ranking within the chosen scope (with each student's class rank), or a subject ranking when `subjectId` is given |
| `GET` | `/schools/{schoolId}/examinations/{examinationId}/performance-alerts` | Super Teacher, platform administrator, head of department (own department, once published) | Alerts raised by the school's configured thresholds |
| `POST` | `/schools/{schoolId}/analysis/comparisons` | Super Teacher, platform administrator, head of department (within their department, both examinations published) | Compare two examinations (for example across academic years) for a class, standard, department or school |
| `GET` | `/schools/{schoolId}/analysis-settings` | Active school member | The AB / ABC / DEU grade-group definitions |
| `PUT` | `/schools/{schoolId}/analysis-settings` | Super Teacher / platform administrator | Change the AB / ABC / DEU definitions (audited) |
| `GET` `POST` | `/schools/{schoolId}/alert-rules` | Super Teacher / platform administrator | List or create alert thresholds (audited) |
| `PATCH` `DELETE` | `/schools/{schoolId}/alert-rules/{ruleId}` | Super Teacher / platform administrator | Change or delete an alert threshold (audited) |

Inputs and successful responses are defined in `lib/api-spec/openapi.yaml`, validated through generated Zod schemas, and used by generated React Query hooks. Unauthorized requests return `401`; role/scope failures return `403`; missing records return `404`.

Student IDs and enrolments are retained; ordinary student management has no delete endpoint. The promotion workflow does not infer outcomes from marks. Marks-entry endpoints remain out of scope; they must call the mark-entry gate described below.

## Bootstrap configuration

Set `INITIAL_PLATFORM_ADMIN_EMAIL` through the workspace secrets/environment flow before claiming the first platform administrator. The value must match the verified email of the signed-in Clerk account. Do not put the email or credentials in source code.

## Academic configuration

New schools are initialized with Infant (Standards 1–3), Middle (4–5), and Upper (6–7) departments and A/B/C class records for Standards 1–7. Classes start inactive. The configuration read endpoint also initializes these defaults for existing schools, without overwriting existing edits.

Academic configuration changes are school-scoped and audited. Only a platform administrator or that school's Super Teacher can change it. A department HOD must be an active HOD member of that same school. When an examination is created by the examination service, it stores a configuration snapshot; subsequent subject or grading edits do not change that examination's snapshot.

## Examination management (Phase 4)

**Mark-entry dates are not exam dates.** `markEntryOpensAt` and `markEntryClosesAt` bound the period in which teachers may enter and edit marks. They say nothing about when students write.

**Time zone.** The school time zone is `Africa/Gaborone` (UTC+2, no daylight saving). Request values without an offset (for example `2026-06-12T16:30`, as the web form sends) are read as school wall-clock time. Values with `Z` or an offset (`+02:00`) are exact instants. Responses always return UTC instants plus a `timezone` field.

**Phases.** `status` is administrative (`draft`, `active`, `archived`). `phase` is derived on every request from status, the window and the server clock:

| Phase | Meaning | Teacher mark entry |
| --- | --- | --- |
| `draft` | Being prepared, or active without a complete window | Refused |
| `upcoming` | Active, before the opening time | Refused (`not_yet_open`) |
| `open` | Opening time reached (inclusive), closing time not reached | Allowed for allocated classes |
| `closed` | Closing time reached (exclusive) | Refused (`closed`) |
| `archived` | Read-only | Refused |

Locking after the closing time is therefore automatic and does not depend on any background job.

**Mark-entry gate.** `authorizeMarkEntry` (`lib/examinationAllocations.ts`) is the single decision for teacher mark entry. It is exposed as `GET …/classes/{classId}/mark-entry-access`. Denial codes: `not_allocated`, `class_not_in_examination`, `examination_not_active`, `not_yet_open`, `closed`. Any future marks-writing endpoint must call it before touching a mark. Only the allocated teacher may enter marks; Super Teachers and platform administrators do not bypass the window and instead extend or reopen it.

**Extension and reopening.** Both require a reason (5–1000 characters) and a new closing time that is in the future and later than the current one. Extension applies to upcoming/open examinations; reopening applies to closed ones. Each change stores the previous deadline, new deadline, user, time and reason in `examination_deadline_changes`, writes an audit entry, and notifies the allocated teachers and the school's Super Teachers (except the person who made the change). Teachers receive `403`.

**Allocation rules.** Allocations are per examination and per class (never per subject), so the teacher covers every student and configured subject in the class. They are separate from annual teaching assignments. Rules: only an active `teacher` member of the same school with an active account can be allocated; the class must be active and participate in the examination; a class has exactly one teacher per examination (a different teacher is a `409` conflict, handing over uses `PATCH`); a teacher can hold many classes; bulk allocation is atomic; archived examinations cannot be re-allocated. Every create, change and removal is audited.

**Examination lifecycle and editing.** Created as `draft`. Activation requires a future closing time and at least one participating class and subject. Participating classes and subjects, and the configuration snapshot, can change only while the examination is a draft; once activated the snapshot is immutable. The window can be edited only before mark entry opens.

**Notifications.** `GET /notifications` now returns `kind` and `examinationId`. Kinds: `examination.allocated`, `examination.allocation_changed`, `examination.allocation_removed`, `examination.opened`, `examination.deadline_approaching`, `examination.deadline_extended`, `examination.closed`, `examination.reopened`. Opening, approaching-deadline (default 48 hours before closing, configurable per examination via `settings.deadlineReminderHours`) and closure are generated by a lifecycle processor that runs every minute in the server process and lazily whenever examinations are read. It is idempotent through `examination_notification_events`; the event key includes the relevant timestamp, so an extension or reopening schedules new reminders for the new deadline.

**Result visibility.** `resultsPublishedAt` is separate from mark-entry locking and has no submission or approval step. Super Teachers and platform administrators always see results. Other users see an examination's results only while published; this is already enforced in `GET /schools/{schoolId}/students/{studentId}`, and future result and analytics endpoints must apply the same rule.

## Online marks entry and audit trail (Phase 5)

**Workflow.** A teacher opens their dashboard, chooses an allocated class, loads the marks sheet, selects a subject, types marks, and presses **Save marks**. Saving is explicit (there is no autosave). Moving between subjects keeps unsaved marks in memory and the header counts them; the browser warns before leaving with unsaved marks. The allocated teacher can enter every configured subject for the class; there is no subject-level allocation. Marks entry needs a live connection: nothing is queued offline, and there is no Excel import.

**Blank is not zero.** `marks` is `null` for blank (not entered or cleared) and a number, including `0`, for an entered mark. A student who missed the examination receives `0`. A student/subject pair that was never entered has no stored row; a cleared mark keeps its row with `marks_awarded = NULL` (so its version history continues). Progress, history and analysis count only non-null marks. Never coalesce `NULL` to `0`.

**Validation (server side, every request).** Numeric only; not negative; at most two decimals; not above the subject's configured maximum for that examination (taken from the examination's configuration snapshot, so per-examination overrides apply); the student must be actively enrolled in the class for the examination's academic year; the subject must be configured for the class's standard in the examination. A rejected entry returns `status: "rejected"` with a `code` (`negative`, `exceeds_maximum`, `not_numeric`, `too_many_decimals`, `not_in_class`) and is not stored; other entries in the same request still save.

**Authorization.** Saving requires the allocated teacher for that class during the open window (`authorizeMarkEntry`). Otherwise the whole request is refused with `403` and a `code` (`not_allocated`, `class_not_in_examination`, `examination_not_active`, `not_yet_open`, `closed`). Super Teachers, HODs and platform administrators can view the sheet but cannot save marks.

**Concurrent editing.** Every stored mark has a `version`. A save sends `expectedVersion` (the version the client last saw, or `null` if it saw no stored mark). The update is a compare-and-set in SQL (`UPDATE … WHERE version = expected`), so a stale writer never overwrites a newer change; it receives `status: "conflict"` with the current `marks`, `version` and `updatedByName`. If the submitted value equals the stored value the entry is `unchanged` (no conflict, no audit). Two simultaneous first-time saves or edits produce exactly one `saved` and one `conflict`. Clients should reload the sheet to refresh versions; the web app offers "Use latest" and "Keep mine".

**Audit trail.** Every applied mark change writes a row to `examination_mark_audits` in the same database transaction as the mark: user, time, school, examination, class, student, enrollment, subject, previous mark, new mark, maximum, previous and new version, and action (`created`, `updated`, `cleared`). Unchanged and rejected entries write nothing. Allocation changes, deadline extensions, reopening, student transfers, academic configuration changes, school/user/membership status changes and result publication are recorded in `audit_logs`. Both tables are append-only: no API route edits or deletes them, and database triggers reject `UPDATE`, `DELETE` and `TRUNCATE` (installed idempotently at API start-up by `installAuditProtection`; only an explicit maintenance transaction setting `app.audit_maintenance = 'on'` bypasses them, which the application never does).

**Calculation engine.** `lib/calculationEngine.ts` is the single place for percentages and grades. Percentages use each subject's configured maximum; the overall is total obtained ÷ total possible × 100; the non-CAPA overall excludes CAPA subjects from both the marks obtained and the maximum possible. A blank subject contributes nothing and, by default, withholds the overall until every counted subject is entered (so a half-entered student is not reported as low). Subject grades are stored at save time from the examination's grading snapshot. Analytics are built on this module in Prompt 6.

## Academic analysis and calculation engine (Phase 6)

**One engine.** Every analytical figure comes from `lib/analysisEngine.ts` (built on `calculationEngine.ts`). A scope (class, standard, department, school) is simply the set of students passed to the same functions, so a Standard 7 analysis combines every participating Standard 7 class by construction and cannot drift from the class figures. Reports, rankings, comparisons and alerts all use `analyseScope`.

**Blank is never zero.** A blank mark is pending: it adds nothing to marks obtained or maximum possible, and is never in a denominator. A genuine zero is assessed, graded and averaged. Every group reports `expected`, `assessed` (entered, including zeros), `enteredZero` and `pending`; the examination overview shows entered, entered-zero and pending marks separately.

**Subject analysis** (combined, boys, girls): students assessed, total obtained, total possible, average percentage (total obtained ÷ total possible × 100, weighted by each entry's maximum), plain mean of student percentages, highest and lowest (as marks, maximum and percentage), the grade distribution for every configured grade with counts and percentages, and AB%, ABC% and DEU%. Every percentage uses *assessed* students of that group as its denominator, so students with blank marks never lower a gender comparison. Counts are returned next to every percentage. Students of another or unspecified gender are in "combined" only (`otherCount`). When a subject has different maximums in the standards analysed, `mixedMaximums` is set and percentages stay comparable.

**Overall performance.** Overall % = total marks obtained ÷ total possible × 100, computed twice: including CAPA, and excluding CAPA, where CAPA subjects are removed from both the marks obtained and the maximum possible (never by subtracting percentages). Only subjects flagged to count in the overall are used. A student has an overall result only when every counted subject is entered; otherwise the result is incomplete and only a labelled provisional percentage exists. Excluding-CAPA completeness needs only the non-CAPA subjects. Overall grades use the examination's own saved grade boundaries.

**AB / ABC / DEU** default to A,B / A,B,C / D,E,U and are configurable per school (`analysis-settings`). Changing them changes how bands are reported, not any mark or grade. Every report returns the definitions it used.

**Rankings.** Percentage-based competition ranking (1, 2, 2, 4). Overall ranking uses complete results only; incomplete students are listed unranked with a provisional percentage. The same function ranks any scope, so class ranking is the default and standard, department and school rankings are available by choosing a wider scope; every row also carries the student's class rank. Subject ranking ranks by subject percentage so different maximums compare fairly; blank marks are unranked, a zero is ranked.

**Comparison.** Only subjects present in both examinations are compared (by subject id); others are listed as not compared. Warnings state differing maximum marks, CAPA or overall-inclusion settings, grade boundaries, overall-feeding subject sets and participant counts. `overallComparable` is true only when the same subjects feed the overall and the grade scales match. Compared: subject averages and AB/ABC/DEU, overall including and excluding CAPA, boys and girls, grade distributions, and class performance, all as percentage points (second minus first).

**Alerts.** Rules (metric, direction, threshold 0 to 100, level, optional subject, minimum assessed students, severity) are defined by the Super Teacher. Nothing is seeded, so with no rules there are no alerts. Groups with fewer assessed students than the rule's minimum never raise it.

**Historical integrity.** Subjects, maximum marks, CAPA and overall flags and grade boundaries come from the examination's configuration snapshot, never the school's current setup. New snapshots also record each standard's department, so re-assigning a standard later does not change an old department analysis (`definitions.departmentMapping` is `snapshot`, or `current` for older examinations). AB/ABC/DEU definitions and alert thresholds are reporting settings and apply when a report is viewed.

**Who sees what.** Super Teachers and platform administrators: everything, at any time. Heads of department: the department they head (and its standards and classes). Allocated teachers: their own class. HODs and teachers see nothing until the Super Teacher publishes the examination's results. Alerts and comparison are for Super Teachers and heads of department. Students counted: those enrolled in the examination's academic year in a participating class who are active or completed the year, plus anyone with an entered mark; a withdrawn learner with no marks is neither pending nor zero.
