# Matshwao

Matshwao is a multi-school examination management system for Botswana schools, beginning with Diphetogo Primary School.

## Run & Operate

- `pnpm --filter @workspace/api-server run dev` — run the API server (port 5000)
- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- `pnpm --filter @workspace/api-server run test:unit` — API authorization, academic validation, and student matching unit tests
- `pnpm --filter @workspace/api-server run test:integration` — development-database academic and student lifecycle tests
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas from the OpenAPI spec
- `pnpm --filter @workspace/db run push` — push DB schema changes (dev only)
- Required env: `DATABASE_URL` — Postgres connection string
- Set up the existing Clerk Auth integration before using sign-in or protected API routes; keep its keys in Replit's auth/secrets configuration, never source files.

## Stack

- pnpm workspaces, Node.js 24, TypeScript 5.9
- API: Express 5
- DB: PostgreSQL + Drizzle ORM
- Validation: Zod (`zod/v4`), `drizzle-zod`
- API codegen: Orval (from OpenAPI spec)
- Build: esbuild (CJS bundle)

## Where things live

- `artifacts/matshwao` — React application
- `artifacts/api-server` — shared Express API, Clerk middleware, and routes
- `lib/api-spec/openapi.yaml` — API contract source of truth
- `lib/db/src/schema/` — PostgreSQL / Drizzle schema
- `PROJECT_SPEC.md` — product requirements and access rules
- `DATABASE_SCHEMA.md` — schema relationships and constraints
- `API_DOCUMENTATION.md` — endpoints and permissions
- `BUILD_PROGRESS.md` — completed work, verification status, and next phase

## Architecture decisions

- Clerk owns authentication, password reset, verification, and web sessions; Matshwao enforces application roles in the API.
- Roles are global only for platform administrators; school roles live on school memberships.
- Pending sign-ups have no access until a verified invitation or the configured first-admin claim activates them.
- The existing workspace uses Drizzle; preserve that database layer instead of introducing a second ORM.

## Product

Phase 1 provides secure sign-in, school/user administration, scoped dashboards, audit activity, and user notifications. Phase 2 adds academic configuration. Phase 3 adds permanent student profiles, annual enrolments, transfers, historical results, and confirmed progression. Marks entry, examination teacher allocation workflows, analytics, and report generation remain future work.

## User preferences

Build in phases; do not implement future academic features prematurely, replace working functionality, or use mock data as a substitute for real behavior. Keep project and database documentation current.

## Gotchas

- Set `INITIAL_PLATFORM_ADMIN_EMAIL` through the environment/secrets flow before claiming the first platform administrator.
- Development seed command: `NODE_ENV=development pnpm --filter @workspace/db run seed:development`. It seeds only Diphetogo Primary School and its settings.
- Update `lib/api-spec/openapi.yaml` before route/client contract changes, then rerun API codegen.

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details
