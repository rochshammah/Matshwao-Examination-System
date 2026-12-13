# Matshwao — Project Specification

## Product

Matshwao is a multi-school examination management system for Botswana schools. It is intended to let teachers enter examination marks online and let school leaders monitor academic performance and generate reports.

- Initial school: Diphetogo Primary School
- Timezone: `Africa/Gaborone`
- Currency: Botswana pula (BWP), only where currency is relevant
- Delivered through Phase 3: secure sign-in, school-scoped identity and access, school/user administration, audit activity, notifications, academic configuration and examination snapshots, permanent student profiles, annual enrolments, duplicate review, transfer history, and confirmed promotion/repetition.

- Phase 4 adds examination sessions with a teacher mark-entry window (Africa/Gaborone), class-level teacher allocations, deadline extension and reopening with audit, in-app examination notifications, a monitoring dashboard, and result publication control.

- Phase 5 adds online marks entry with an explicit Save button, backend mark validation, version-based concurrency control, a teacher dashboard, a central calculation engine, an immutable per-mark audit trail, and database-level protection of audit records.

- Phase 6 adds a central, tested academic calculation engine and analysis for classes, standards, departments and the whole school: subject and overall (including and excluding CAPA) results, boys versus girls, grade distributions, configurable AB/ABC/DEU, class and subject rankings, examination comparison across years, configurable performance alerts, and snapshot-based historical integrity.

Printed report generation remains a future phase. Examination results already recorded in the database can be viewed in a student's history.

## Roles and access

- **Platform administrator**: authorized cross-school access; create and suspend/reactivate schools; view users and activity across schools; activate, suspend, and deactivate accounts.
- **Super Teacher**: school-scoped academic administrator; manage membership invitations and view users/activity for schools where they hold an active Super Teacher membership; configure academic years, classes, subjects, and grading.
- **Teacher**: access only their active school membership. A Super Teacher can activate or deactivate teacher access. Teachers cannot assign themselves to classes or examinations, and cannot extend or reopen them. A teacher can enter marks (once that feature exists) only for classes they are allocated to, and only inside the mark-entry window.
- **HOD**: read-only access within their school membership. A Super Teacher can assign active HOD members to the school's academic departments.

The platform administrator role is global. Super Teacher, Teacher, and HOD roles are stored per school. Backend authorization is mandatory; frontend visibility is not a security boundary.

## Authentication and account lifecycle

- Clerk provides sign-in, email verification, password reset, and secure browser sessions.
- The backend maps Clerk identities to Matshwao user records.
- A verified, invited user receives the invited school membership after signing in. Uninvited sign-ups remain pending and cannot use protected application functions.
- Suspended and deactivated accounts are denied by backend middleware.
- The first platform administrator can be claimed only by the verified email configured in `INITIAL_PLATFORM_ADMIN_EMAIL`, and only before a platform administrator exists.
- School invitations are sent through Clerk. Invitation role and school are stored in the application database and activated only after the invited email signs in.

## School isolation and records

Every school-owned record has a school relationship. Users can belong to more than one school, with a role per membership. Ordinary users only receive data for active schools where they have an active membership. Only platform administrators can access cross-school records.

Audit records use a nullable school reference for authorized platform-wide actions. Notifications belong to one user and are only readable or writable by that user.

Student profiles are permanent and separate from annual enrolments. A school may record one enrolment per student per academic year; transfers and progression preserve prior placement and examination history. Possible profile duplicates are reviewed by an authorized school administrator and are never merged automatically.

## Academic structure and configuration

Each school has Infant (Standards 1–3), Middle (4–5), and Upper (6–7) departments; Standards 1–7; and A/B/C class records. Class records default to inactive so each school activates only the classes it uses. Schools configure their own academic years, subjects, per-standard maximum marks, CAPA and overall-result flags, and complete A–U grading scale. Examinations retain a snapshot of the subject and grading configuration used at creation, including any exam-specific overrides.

## Technology in this workspace

The current Replit workspace uses a pnpm monorepo, React, TypeScript, Vite, Express, and PostgreSQL with Drizzle ORM. The project preserves that existing database layer rather than adding Prisma alongside it or replacing the workspace foundation. Database access uses `DATABASE_URL`; Vercel, Render, and Neon deployment configuration is not included.

## Examination management

Examinations belong to an academic year and carry a mark-entry window: the period in which teachers may enter and edit marks. It is not the date students write. The phase is derived from the stored times and the server clock, so mark entry locks automatically at the closing time; the backend decides, not the frontend. Teachers are allocated per examination and per class and cover every subject in that class. Only a Super Teacher (or platform administrator) creates examinations, allocates teachers, extends or reopens the window (with a recorded reason), and publishes results. Result publication is independent of mark-entry locking, and there is no mark-submission or approval workflow.

## Marks entry

Only the teacher allocated to a class can enter marks for it, for every configured subject of that class, and only inside the examination's mark-entry window. A blank mark means not yet entered; zero is a real mark and is what a student who missed the examination receives. Marks are validated on the server (numeric, not negative, at most two decimals, not above the subject's configured maximum). Edits carry a version so simultaneous editing is reported as a conflict instead of silently overwriting. Every mark creation and change is recorded in an append-only audit trail. Marks entry requires an internet connection; there is no offline entry and no spreadsheet import.

## Academic analysis

All analysis uses one calculation engine. Blank marks are pending and never counted as zero; genuine zeros are assessed. Overall percentage is total obtained over total possible, and the excluding-CAPA overall removes CAPA from both. Results come from each examination's saved configuration, so later changes to grading or subject setup never alter a past examination. Super Teachers analyse everything; heads of department their department; allocated teachers their class, both only after results are published.
