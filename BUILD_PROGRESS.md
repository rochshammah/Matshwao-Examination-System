# Matshwao — Build Progress

## Completed in Phase 1

- Created the React + TypeScript application artifact.
- Provisioned Replit-managed Clerk authentication and added the production Clerk proxy integration.
- Defined typed API contracts for identity, dashboards, schools, users, activity, and notifications.
- Added the initial PostgreSQL schema for schools, settings, users, memberships, invitations, audit logs, and notifications.
- Implemented role/school-scope authorization, same-origin protection, school administration, invitations, account status management, and user-owned notifications.
- Added the initial school development seed script. It does not create teacher or student records.
- Built the Phase 1 responsive frontend with role-aware navigation, dashboards, school and user administration, activity, notifications, and Clerk sign-in/sign-up.
- Added unit tests for the school-scope and account-status authorization rules.

## Completed in Phase 2

- Added Infant, Middle, and Upper departments, Standards 1–7, and inactive A/B/C class records for each school.
- Added school-scoped HOD assignment and Super Teacher controls for class activation.
- Added academic year creation, editing, active/closed state, and retained history.
- Added school-specific subject management, standard-specific maximum marks, CAPA and overall-result settings.
- Added editable A–U grading boundaries with full-coverage and overlap validation.
- Added examination records with immutable snapshots of subject maxima, CAPA/inclusion settings, and grading boundaries; supports examination-specific subject overrides.
- Built responsive academic configuration pages for departments, classes, academic years, subjects, and grading.
- Added unit and database integration tests for validation, CRUD behavior, snapshots, and school isolation.

## Completed in Phase 3

- Extended the existing school and user management paths: platform administrators manage schools, verify account state, and invite/manage Super Teachers; Super Teachers manage school teachers, HOD assignments, and teacher access. Teachers cannot assign themselves to classes or examinations.
- Added permanent student profiles with optional guardian details, per-school case-insensitive student number uniqueness, and automatic `STU-######` numbering.
- Added same-school duplicate checks by student number, similar name, and available date of birth. The workflow shows possible matches and requires an explicit choice to continue; it never merges records automatically.
- Added one annual enrolment per student per academic year, with standard, class, status, enrolment date, and promotion/repetition history.
- Added editable profile details, searchable student directory across current and previous enrolments, student history, class-transfer history, and previously recorded examination results.
- Added preview-and-confirm student progression for selected students, including promotion, repetition, completion, withdrawal, and transfer-out. Promotion and repetition create new annual enrolments without deleting prior history, and outcomes are never calculated automatically from marks.
- Added examination teacher allocation data structures only; allocation workflows remain for Phase 4.
- Added integration coverage for duplicate handling, school isolation, generated student numbers, search, enrolment, transfers, promotion, repetition, exits, and preserved examination history.

## Completed in Phase 4

- Extended `examinations` with description, status (`draft`/`active`/`archived`), a mark-entry opening and closing time, per-examination settings, and a result-publication timestamp. Added `examination_classes`, `examination_subjects`, `examination_deadline_changes`, and `examination_notification_events`. Extended `notifications` with `kind` and `examination_id`. All changes are additive; `examination_teacher_allocations` now allows exactly one teacher per class per examination.
- Examination sessions: a Super Teacher creates a draft for an academic year, chooses participating classes (standards are derived) and subjects, may override subject maxima for that examination, and activates it. The configuration snapshot reflects only the participating classes and subjects, and is immutable once the examination is activated.
- Mark-entry window (Africa/Gaborone): dates are stored as instants; zone-less input is read as school time. The phase is derived on every request from the stored times and the server clock, so entry locks automatically at the closing time with no scheduled job involved. The window is inclusive at opening and exclusive at closing.
- Backend enforcement point: `authorizeMarkEntry` and `GET …/classes/{classId}/mark-entry-access` return an allow/deny decision with a reason code. Only the allocated teacher during the open window is allowed.
- Class-level teacher allocations: allocate one teacher to many classes (atomic), change, remove and list. School rules are enforced (active same-school teacher only, participating active class, one teacher per class, no changes once archived). Each change is audited and notifies the people affected.
- Deadline extension and reopening: Super Teacher/platform administrator only; a reason is required; previous and new deadline, user, time and reason are stored and audited.
- In-app notifications for allocation (and change/removal), examination opening, approaching deadline, extension, closure and reopening, linked to the examination and shown with a link on the Notifications page. Time-driven notices are idempotent and generated by a one-minute timer and lazily on reads.
- Monitoring dashboard (`/examinations`): active, upcoming, closed and draft examinations with windows, allocated teachers, participating classes and mark-entry progress (marks recorded vs. active enrolled students × configured subjects). Teachers get a "My examinations" view limited to their own allocations. The detail page has the allocation manager, extend/reopen dialogs, deadline history and result publication.
- Result publication: a simple publish/hide control, separate from mark-entry locking, with no submission or approval step. Unpublished results are now hidden from non-managers in the existing student-history endpoint.

## Phase 4 verification

- Full workspace typecheck passed; the web app and API server production builds succeeded.
- API unit tests passed: 27 (15 new, covering exact opening/closing boundaries, access decisions, deadline-change validation and Africa/Gaborone parsing).
- Integration tests passed: 29 across 4 suites, including 16 new service tests (creation, allocation rules, deadline enforcement with an injected clock, extension, reopening, idempotent notifications, monitoring progress, result publication) and 11 new HTTP tests that run the real Express app, real middleware and a real PostgreSQL database with only Clerk's identity lookup replaced.
- The unauthorized-request tests cover: no session (401 on all 14 new routes), cross-origin (403), pending account (403), non-members and Super Teachers of other schools (403/404), teachers and HODs attempting every write (403, with database state asserted unchanged), a teacher also being Super Teacher of a different school (403), and teachers extending or reopening (403). Removing the Super Teacher guard in a trial made three of these tests fail, confirming they exercise the guard.

## Phase 4 limits and decisions to confirm

- There is no marks-entry write endpoint yet. The backend gate exists and is tested through the access endpoint, but nothing writes marks through it. The marks phase must call `authorizeMarkEntry` before every mark write.
- Only the allocated teacher can enter marks. Super Teachers and platform administrators do not bypass the window; they extend or reopen. HODs and Super Teachers cannot be allocated (teacher role only). These are easy to change in `examinationAllocations.ts` if the school wants otherwise.
- "Approaching deadline" defaults to 48 hours before closing and can be set per examination.
- The examination list and monitoring endpoints take no query parameters (the existing API convention avoids mixing path and query parameters), so filtering by academic year is done in the web app.
- The new screens are type-checked and built, but have not been exercised in a signed-in browser because Clerk is not configured in this workspace. The lifecycle timer runs inside the API process; if the API is hosted on a platform that sleeps, notices are still produced the next time examinations are read.
- Test fixtures are created and removed by `examinationTestKit.ts`; the tests need `DATABASE_URL` and `NODE_ENV=development`.

## Completed in Phase 5

- Teacher dashboard (`/examinations` for teachers): allocated examinations and classes only, mark-entry window in school time, per-class and per-subject progress, outstanding marks, and recent examination notifications with links.
- Marks-entry sheet (`/examinations/:id/classes/:classId/marks`): spreadsheet-style table with student number, name, gender, marks, maximum and entry status; subject tabs with progress; search; sortable columns; Enter/Arrow/Shift+Enter/Tab/Esc keyboard navigation; clear focus ring; responsive layout; unsaved/saving/saved/failed/connection-lost/conflict indicators; explicit **Save marks** button (also Ctrl+S) and a leave-page warning for unsaved marks. Rows are memoised so typing re-renders one row.
- Backend validation of every mark; blank (`NULL`) and zero are kept distinct in the database, the API, progress counts and student history.
- Concurrency: per-mark `version` with a SQL compare-and-set. Conflicts return the latest value and who changed it; the UI offers "Use latest" and "Keep mine". Same-value saves are no-ops.
- Central calculation engine (`calculationEngine.ts`): percentages from configured maxima, overall, non-CAPA overall (CAPA excluded from both obtained and possible), and grades, using integer hundredths to avoid floating-point error.
- Audit: per-mark `examination_mark_audits` written in the same transaction; a manager "Mark audit" viewer per class; allocation, deadline, reopening, transfer, academic-configuration and user-management audit coverage verified by tests; `audit_logs` and the mark audit table are append-only via database triggers.

## Phase 5 verification

- Full workspace typecheck passed; web and API production builds succeeded.
- 44 API unit tests, 62 integration tests (including all Phase 2 to 4 suites with the audit triggers active) and 23 web tests passed.
- New tests cover: mark entry, editing, zero marks, blank marks, clearing, maximum and per-examination-maximum validation, rejected marks leaving no row or audit, deadline locking at exact instants and unlocking by reopening, teacher class restrictions (wrong teacher, wrong class, smuggled students, handed-over classes), concurrent editing (stale versions, same-value saves, two truly simultaneous saves), audit records and their immutability (SQL `UPDATE`/`DELETE`/`TRUNCATE` refused), audit coverage across modules, and the full permission matrix over the real Express app.
- Trial mutations (removing the version check, storing blank as zero, skipping the window gate, showing a rejected or failed save as saved, parsing blank as zero) each made tests fail.

## Phase 5 limits and decisions to confirm

- **Autosave was replaced by an explicit Save button at your request.** The save engine still supports autosave (an option, covered by tests) if you want it back.
- The new screens are type-checked, built and their save logic unit tested, but have not been exercised in a signed-in browser (Clerk is not configured in this workspace). Please try a class end to end before relying on it.
- Students whose enrolment is not `active` (withdrawn, completed) are not shown on the sheet. A student transferred to another class appears in the new class with their existing marks.
- Subject grades are written at save time from the examination's grading snapshot. Overall figures and rank are not stored; they come from the calculation engine in Prompt 6. Rounding policy for overall percentages is deliberately left to Prompt 6.
- Audit triggers are installed when the API starts (they cannot be expressed in the Drizzle schema). If the database user cannot create triggers the API logs an error and continues; check the log for "Audit record protection is active".
- The mark audit viewer shows the latest 500 changes per class.
- `pnpm install` is needed once (vitest was added to the web app).

## Completed in Phase 6

- Central analysis engine (`analysisEngine.ts`, on `calculationEngine.ts`): one summariser behind every subject, overall, class, standard, department, school, comparison and alert figure. A scope is a set of students, so scopes cannot disagree.
- Subject analysis (combined, boys, girls): assessed, pending, entered zero, totals, weighted average, highest, lowest, full grade distribution, AB/ABC/DEU, all with assessed-student denominators and counts beside percentages.
- Overall including and excluding CAPA (CAPA removed from both marks and maximum), completeness (complete, incomplete, not started), overall grades from the examination's saved boundaries.
- Missing marks: entered, entered-zero and pending shown separately; blank never becomes zero.
- Analysis levels: class, standard, department, school, with permissions (Super Teacher everything; HOD their department; teacher their class; non-managers only after publication).
- Rankings: percentage-based competition ranking; class ranking, subject ranking, and standard/department/school rankings by choosing a wider scope; incomplete overall results are unranked and shown as provisional.
- Examination comparison across years with compatibility warnings (maximums, CAPA, grade scales, participants, unmatched subjects), covering subjects, overall, CAPA/non-CAPA, gender, grade distribution and classes.
- Configurable AB/ABC/DEU definitions and Super Teacher-defined alert rules (no built-in thresholds), audited.
- Historical integrity: analysis reads the examination snapshot, which now also records each standard's department.
- Web: `/analysis` (Overview, Subjects with charts, Overall, Grades, Rankings, Alerts, Settings) and `/analysis/compare`.

## Phase 6 verification

- Workspace typecheck clean; web and API production builds succeeded.
- 79 API unit tests (including 35 engine tests on a hand-built dataset with different maximums, CAPA, zeros, pending marks, ties and every gender), 97 integration tests and 28 web tests passed.
- Integration tests compare the service's class, standard, department and school analysis with a brute-force calculation written independently of the engine, and prove school totals equal the sum of the classes.
- Tests also cover: gender denominators, configurable bands, rankings and ties, alerts and thresholds, comparison across academic years (different maximums, participants and grade scales), settings and rules, and permissions over the real Express app (unpublished results, teacher own class, HOD own department, other schools, unauthenticated, cross-origin).
- Historical integrity test changes grade boundaries, subject maximums, CAPA and overall flags and a standard's department after an examination exists, and shows its analysis and rankings are unchanged while a new examination uses the new setup.
- Mutation trials (blank treated as zero, wrong denominators, sequential tie ranks, CAPA removed from maximum only, snapshot department mapping ignored, publication gate removed, teacher scope widened) each made tests fail.

## Phase 6 limits and decisions to confirm

- The new screens are typechecked, built and their formatting is unit tested, but have not been exercised in a signed-in browser (Clerk is not configured here). Please check each tab with real data.
- Average percentage is weighted (total obtained over total possible); the plain mean of student percentages is also returned. They are equal when maximums are equal.
- Highest and lowest are by percentage and shown with marks and maximum, because maximums can differ across standards.
- Students counted: active or completed enrolments in participating classes, plus anyone with an entered mark.
- Overall results exist only when every counted subject is entered. Rounding is applied only for display (one decimal).
- AB/ABC/DEU definitions and alert rules apply when a report is viewed (they are reporting settings), unlike grades, maximums and CAPA, which are fixed per examination.
- Comparison is for Super Teachers and heads of department; both examinations must be published for a head of department. Teachers cannot compare.
- Examinations created before Phase 6 have no saved department membership, so their department analysis uses the current setup and says so.
- Printed or exported reports are not part of this phase.

## Verification completed

- Full workspace TypeScript check passed.
- API authorization unit tests passed: 6/6.
- Development database schema push and initial-school seed completed.
- API and web workflows are running; `/api/healthz` returns healthy.
- Public landing page was visually checked, and unauthenticated `/api/auth/me` correctly returns 401.
- Phase 2 full workspace TypeScript check passed.
- API unit tests passed: 10/10, including academic validation and authorization.
- Academic database integration test passed, covering default structures, HOD assignment, classes, years, subjects, grades, snapshot immutability, and school isolation.
- Phase 2 development database schema push and idempotent academic seed completed.
- API and web workflows restarted successfully; `/api/healthz` returns 200 and the academic API correctly requires sign-in.
- The academic configuration screens remain unverified in a signed-in browser session.
- Phase 3 full workspace typecheck passed.
- Phase 3 API unit tests passed: 12 tests, including student duplicate-matching behavior.
- Development schema push completed; academic and student lifecycle integration tests passed: 2 test suites, including historical enrolment, transfer, and examination-result retention.

## Remaining setup and limits

- The current imported Replit workspace does not have Clerk Auth configured. Protected API routes and signed-in screens cannot be verified or used until authentication is connected.
- Set `INITIAL_PLATFORM_ADMIN_EMAIL` to a verified address before claiming the first platform administrator.
- Signed-in role-specific screens and Clerk invitation acceptance still need a real account to verify.
- Vercel, Render, and Neon deployment configuration is not included.

## Known decisions and limits

- This workspace's existing database layer is Drizzle, not Prisma. Phase 1 preserves it rather than introducing a second ORM or replacing the scaffold.
- Clerk manages passwords, resets, verification, and browser sessions; Matshwao stores application roles and school memberships.
- Student profiles, enrolments, history, examination sessions, mark-entry windows, teacher allocations and monitoring are implemented. Online marks entry and the audit trail are implemented. Academic analysis is implemented; printed reports remain a future phase.

## Next recommended phase

After first-admin setup and signed-in verification, implement printable reports and exports on the analysis engine (gated by result publication).

