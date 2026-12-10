import { installAuditProtection, pool } from "@workspace/db";
import app from "./app";
import { processExaminationLifecycle } from "./lib/examinationNotifications";
import { logger } from "./lib/logger";

const rawPort = process.env["PORT"];

if (!rawPort) {
  throw new Error(
    "PORT environment variable is required but was not provided.",
  );
}

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

app.listen(port, (err) => {
  if (err) {
    logger.error({ err }, "Error listening on port");
    process.exit(1);
  }

  logger.info({ port }, "Server listening");
});

// Audit records are append-only: install (idempotently) the database triggers
// that reject UPDATE/DELETE/TRUNCATE on audit tables.
installAuditProtection(pool)
  .then(() => logger.info("Audit record protection is active"))
  .catch((err: unknown) => {
    logger.error({ err }, "Could not install audit record protection");
  });

// Time-driven examination notifications (opening, approaching deadline,
// closure). They are also generated lazily whenever examinations are read, and
// mark-entry locking never depends on this timer: it is computed per request.
const LIFECYCLE_INTERVAL_MS = 60_000;
const lifecycleTimer = setInterval(() => {
  processExaminationLifecycle().catch((err: unknown) => {
    logger.error({ err }, "Examination lifecycle processing failed");
  });
}, LIFECYCLE_INTERVAL_MS);
lifecycleTimer.unref();
