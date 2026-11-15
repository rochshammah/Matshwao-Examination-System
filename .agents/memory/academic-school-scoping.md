---
name: Academic school scoping
description: Same-school relationship validation and composite foreign-key migration behavior in Matshwao's academic schema.
---

For school-owned academic relationships, retain normal foreign keys for referenced records and enforce same-school ownership in the server-side write path. Cover this with integration tests that attempt or verify cross-school assignments.

**Why:** Adding new composite foreign keys against composite unique targets failed during this workspace's Drizzle schema push with PostgreSQL's “no unique constraint matching given keys” error. Simple foreign keys plus explicit school-scoped validation allowed the additive schema push to complete.

**How to apply:** Before adding multi-column school ownership foreign keys, test how the development schema push orders their target uniqueness constraints. Do not assume fresh composite keys and foreign keys will be applied in dependency order.
