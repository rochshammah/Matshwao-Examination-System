import pg from "pg";

if (process.env.NODE_ENV !== "development") {
  throw new Error(
    "Development seed refused: set NODE_ENV=development to seed only a development database.",
  );
}

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL must be set before running the development seed.");
}

const { Pool } = pg;
const pool = new Pool({ connectionString: process.env.DATABASE_URL });

try {
  const inserted = await pool.query(
    `INSERT INTO schools (name, slug, status, timezone)
     VALUES ($1, $2, 'active', $3)
     ON CONFLICT (slug) DO NOTHING
     RETURNING id`,
    [
      "Diphetogo Primary School",
      "diphetogo-primary-school",
      "Africa/Gaborone",
    ],
  );
  const school =
    inserted.rows[0] ??
    (
      await pool.query(
        "SELECT id FROM schools WHERE slug = $1 LIMIT 1",
        ["diphetogo-primary-school"],
      )
    ).rows[0];

  if (!school?.id) {
    throw new Error("Development seed could not find the initial school.");
  }

  await pool.query(
    `INSERT INTO school_settings (school_id, timezone)
     VALUES ($1, $2)
     ON CONFLICT (school_id) DO NOTHING`,
    [school.id, "Africa/Gaborone"],
  );

  process.stdout.write(
    "Development seed ready: Diphetogo Primary School (no user or student records created).\n",
  );
} finally {
  await pool.end();
}
