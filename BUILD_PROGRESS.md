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

## Outstanding

- Verify backend typechecking, database schema push, seed, and unit tests.
- Restart the API and web workflows and inspect the running preview and logs.
- Configure `INITIAL_PLATFORM_ADMIN_EMAIL` before claiming the first platform administrator.
- Deploy configuration for Vercel, Render, and Neon is not part of this phase.

## Known decisions and limits

- This workspace's existing database layer is Drizzle, not Prisma. Phase 1 preserves it rather than introducing a second ORM or replacing the scaffold.
- Clerk manages passwords, resets, verification, and browser sessions; Matshwao stores application roles and school memberships.
- No exam, student, class, subject, marks-entry, analytics, or report functionality is included yet.

## Next recommended phase

Complete the verification items above, then implement school academic setup (students, classes, and subjects) as a separate phase before examinations and marks entry.

