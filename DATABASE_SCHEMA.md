# Matshwao — Database Schema

The Phase 1 schema uses PostgreSQL and Drizzle ORM. UUIDs are primary keys. Timestamps are stored with timezone information. Use schema changes additively and preserve existing production data.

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

## Authentication sessions

Clerk owns password storage, email verification, reset flows, and browser sessions. Matshwao does not store passwords or duplicate Clerk sessions in PostgreSQL.

## Tenant isolation

Memberships and school-owned tables use foreign keys. API queries scope ordinary users through active memberships and active schools. Platform-wide access is granted only to users with the backend-verified `platform_admin` role.

