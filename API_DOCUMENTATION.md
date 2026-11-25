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

Inputs and successful responses are defined in `lib/api-spec/openapi.yaml`, validated through generated Zod schemas, and used by generated React Query hooks. Unauthorized requests return `401`; role/scope failures return `403`; missing records return `404`.

Student IDs and enrolments are retained; ordinary student management has no delete endpoint. The promotion workflow does not infer outcomes from marks. Teacher allocation and marks-entry workflows remain out of scope.

## Bootstrap configuration

Set `INITIAL_PLATFORM_ADMIN_EMAIL` through the workspace secrets/environment flow before claiming the first platform administrator. The value must match the verified email of the signed-in Clerk account. Do not put the email or credentials in source code.

## Academic configuration

New schools are initialized with Infant (Standards 1–3), Middle (4–5), and Upper (6–7) departments and A/B/C class records for Standards 1–7. Classes start inactive. The configuration read endpoint also initializes these defaults for existing schools, without overwriting existing edits.

Academic configuration changes are school-scoped and audited. Only a platform administrator or that school's Super Teacher can change it. A department HOD must be an active HOD member of that same school. When an examination is created by the examination service, it stores a configuration snapshot; subsequent subject or grading edits do not change that examination's snapshot.

