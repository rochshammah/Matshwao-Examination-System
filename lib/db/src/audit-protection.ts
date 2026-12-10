import type { Pool, PoolClient } from "pg";

/**
 * Makes audit records append-only at the database level, as defence in depth
 * behind the API (which has no route that edits or deletes them).
 *
 * UPDATE, DELETE and TRUNCATE on `audit_logs` and `examination_mark_audits`
 * are rejected unless the transaction explicitly opts in with
 * `set_config('app.audit_maintenance', 'on', true)`. Only maintenance scripts
 * and automated test clean-up do that; the application never does.
 *
 * Idempotent; safe to run on every start-up.
 */
export const AUDIT_PROTECTION_SQL = `
CREATE OR REPLACE FUNCTION matshwao_protect_audit_records() RETURNS trigger AS $fn$
BEGIN
  IF current_setting('app.audit_maintenance', true) = 'on' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Audit records are append-only: % on % is not allowed', TG_OP, TG_TABLE_NAME
    USING ERRCODE = '42501';
END;
$fn$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS audit_logs_append_only ON audit_logs;
CREATE TRIGGER audit_logs_append_only
  BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION matshwao_protect_audit_records();
DROP TRIGGER IF EXISTS audit_logs_no_truncate ON audit_logs;
CREATE TRIGGER audit_logs_no_truncate
  BEFORE TRUNCATE ON audit_logs
  FOR EACH STATEMENT EXECUTE FUNCTION matshwao_protect_audit_records();

DROP TRIGGER IF EXISTS examination_mark_audits_append_only ON examination_mark_audits;
CREATE TRIGGER examination_mark_audits_append_only
  BEFORE UPDATE OR DELETE ON examination_mark_audits
  FOR EACH ROW EXECUTE FUNCTION matshwao_protect_audit_records();
DROP TRIGGER IF EXISTS examination_mark_audits_no_truncate ON examination_mark_audits;
CREATE TRIGGER examination_mark_audits_no_truncate
  BEFORE TRUNCATE ON examination_mark_audits
  FOR EACH STATEMENT EXECUTE FUNCTION matshwao_protect_audit_records();
`;

export async function installAuditProtection(pool: Pool): Promise<void> {
  const client = await pool.connect();
  try {
    // Serialise concurrent installers (several processes may start together).
    await client.query("SELECT pg_advisory_lock(7301001)");
    try {
      await client.query(AUDIT_PROTECTION_SQL);
    } finally {
      await client.query("SELECT pg_advisory_unlock(7301001)");
    }
  } finally {
    client.release();
  }
}

/**
 * Runs `work` in a transaction that is allowed to modify audit records.
 * For maintenance scripts and test clean-up only.
 */
export async function withAuditMaintenance<T>(
  pool: Pool,
  work: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT set_config('app.audit_maintenance', 'on', true)");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
