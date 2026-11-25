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
- Student profiles, enrolments, and history are implemented. Marks-entry and examination teacher-allocation workflows, analytics, and reporting remain future phases.

## Next recommended phase

After first-admin setup and signed-in verification, implement student records and marks entry, then analytics and reports.

