# Matshwao — Project Specification

## Product

Matshwao is a multi-school examination management system for Botswana schools. It is intended to let teachers enter examination marks online and let school leaders monitor academic performance and generate reports.

- Initial school: Diphetogo Primary School
- Timezone: `Africa/Gaborone`
- Currency: Botswana pula (BWP), only where currency is relevant
- Phase 1 scope: secure sign-in, school-scoped identity and access, school/user administration, audit activity, notifications, and responsive role-aware application shell

Exam setup, students, classes, subjects, marks entry, analytics, and report generation are future phases and are not represented by placeholder functionality in Phase 1.

## Roles and access

- **Platform administrator**: authorized cross-school access; create and suspend/reactivate schools; view users and activity across schools; activate, suspend, and deactivate accounts.
- **Super Teacher**: school-scoped academic administrator; manage membership invitations and view users/activity for schools where they hold an active Super Teacher membership.
- **Teacher**: access only their active school membership. Marks entry is not in Phase 1.
- **HOD**: read-only access within their school membership. Department-specific academic access is not in Phase 1 because departments and academic records are not yet implemented.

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

## Technology in this workspace

The current Replit workspace already uses a pnpm monorepo, React, TypeScript, Vite, Express, and PostgreSQL with Drizzle ORM. Phase 1 preserves that existing database layer rather than adding Prisma alongside it or replacing the workspace foundation. Database access uses `DATABASE_URL`, so the schema remains PostgreSQL-compatible; Vercel, Render, and Neon deployment are not configured by this phase.

