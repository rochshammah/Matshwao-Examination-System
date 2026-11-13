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
| `GET` | `/notifications` | Active account | List the signed-in user's notifications, optionally unread-only |
| `PATCH` | `/notifications/{notificationId}/read` | Notification owner | Mark a notification as read |

Inputs and successful responses are defined in `lib/api-spec/openapi.yaml`, validated through generated Zod schemas, and used by generated React Query hooks. Unauthorized requests return `401`; role/scope failures return `403`; missing records return `404`.

## Bootstrap configuration

Set `INITIAL_PLATFORM_ADMIN_EMAIL` through the workspace secrets/environment flow before claiming the first platform administrator. The value must match the verified email of the signed-in Clerk account. Do not put the email or credentials in source code.

