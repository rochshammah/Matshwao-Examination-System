import { pool, withAuditMaintenance } from "@workspace/db";

/**
 * Test clean-up only: audit records are append-only at the database level, so
 * removing the ones a test created has to go through the explicit maintenance
 * path. Call this before deleting the schools, users or students they refer to.
 */
export async function purgeAuditRecords(input: {
  schoolIds: readonly string[];
  userIds: readonly string[];
}) {
  const schools = [...input.schoolIds];
  const users = [...input.userIds];
  await withAuditMaintenance(pool, async (client) => {
    await client.query("delete from examination_mark_audits where school_id = any($1)", [schools]);
    await client.query(
      "delete from audit_logs where school_id = any($1) or actor_user_id = any($2)",
      [schools, users],
    );
  });
}
