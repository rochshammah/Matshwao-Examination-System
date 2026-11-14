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

  await pool.query("BEGIN");
  try {
    await pool.query(
      `INSERT INTO school_departments
        (school_id, name, minimum_standard, maximum_standard)
       VALUES
        ($1, 'Infant Department', 1, 3),
        ($1, 'Middle Department', 4, 5),
        ($1, 'Upper Department', 6, 7)
       ON CONFLICT (school_id, name) DO NOTHING`,
      [school.id],
    );
    await pool.query(
      `INSERT INTO school_standards (school_id, department_id, number)
       SELECT $1, department.id, levels.number
       FROM (VALUES
         (1, 'Infant Department'), (2, 'Infant Department'), (3, 'Infant Department'),
         (4, 'Middle Department'), (5, 'Middle Department'),
         (6, 'Upper Department'), (7, 'Upper Department')
       ) AS levels(number, department_name)
       INNER JOIN school_departments AS department
         ON department.school_id = $1
        AND department.name = levels.department_name
       ON CONFLICT (school_id, number) DO NOTHING`,
      [school.id],
    );
    await pool.query(
      `INSERT INTO school_classes (standard_id, code, is_active)
       SELECT standard.id, letters.code, false
       FROM school_standards AS standard
       CROSS JOIN (VALUES ('A'), ('B'), ('C')) AS letters(code)
       WHERE standard.school_id = $1
       ON CONFLICT (standard_id, code) DO NOTHING`,
      [school.id],
    );
    await pool.query("COMMIT");
  } catch (error) {
    await pool.query("ROLLBACK");
    throw error;
  }

  process.stdout.write(
    "Development seed ready: Diphetogo Primary School and academic structure (no user or student records created).\n",
  );
} finally {
  await pool.end();
}
