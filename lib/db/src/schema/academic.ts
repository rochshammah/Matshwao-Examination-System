import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  index,
  jsonb,
  numeric,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import {
  academicYearStatusEnum,
  examinationStatusEnum,
  gradeCodeEnum,
} from "./enums";
import { schoolsTable } from "./schools";
import { usersTable } from "./users";

export const departmentsTable = pgTable(
  "school_departments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schoolsTable.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 80 }).notNull(),
    minimumStandard: smallint("minimum_standard").notNull(),
    maximumStandard: smallint("maximum_standard").notNull(),
    headOfDepartmentUserId: uuid("head_of_department_user_id").references(
      () => usersTable.id,
      { onDelete: "set null" },
    ),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    uniqueIndex("school_departments_school_name_unique").on(
      table.schoolId,
      table.name,
    ),
    index("school_departments_school_idx").on(table.schoolId),
    check(
      "school_departments_standard_range_check",
      sql`${table.minimumStandard} >= 1 AND ${table.minimumStandard} <= ${table.maximumStandard} AND ${table.maximumStandard} <= 7`,
    ),
  ],
);

export const standardsTable = pgTable(
  "school_standards",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schoolsTable.id, { onDelete: "cascade" }),
    departmentId: uuid("department_id")
      .notNull()
      .references(() => departmentsTable.id, { onDelete: "restrict" }),
    number: smallint("number").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("school_standards_school_number_unique").on(
      table.schoolId,
      table.number,
    ),
    index("school_standards_department_idx").on(table.departmentId),
    check(
      "school_standards_number_check",
      sql`${table.number} BETWEEN 1 AND 7`,
    ),
  ],
);

export const classesTable = pgTable(
  "school_classes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    standardId: uuid("standard_id")
      .notNull()
      .references(() => standardsTable.id, { onDelete: "cascade" }),
    code: varchar("code", { length: 1 }).notNull(),
    isActive: boolean("is_active").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    uniqueIndex("school_classes_standard_code_unique").on(
      table.standardId,
      table.code,
    ),
    index("school_classes_standard_idx").on(table.standardId),
    check("school_classes_code_check", sql`${table.code} IN ('A', 'B', 'C')`),
  ],
);

export const academicYearsTable = pgTable(
  "academic_years",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schoolsTable.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 80 }).notNull(),
    startsOn: date("starts_on").notNull(),
    endsOn: date("ends_on").notNull(),
    status: academicYearStatusEnum("status").notNull().default("closed"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    uniqueIndex("academic_years_school_name_unique").on(
      table.schoolId,
      table.name,
    ),
    uniqueIndex("academic_years_one_active_per_school_unique")
      .on(table.schoolId)
      .where(sql`${table.status} = 'active'`),
    index("academic_years_school_status_idx").on(table.schoolId, table.status),
    check(
      "academic_years_date_range_check",
      sql`${table.startsOn} < ${table.endsOn}`,
    ),
  ],
);

export const subjectsTable = pgTable(
  "school_subjects",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schoolsTable.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 160 }).notNull(),
    code: varchar("code", { length: 32 }),
    isActive: boolean("is_active").notNull().default(true),
    isCapa: boolean("is_capa").notNull().default(false),
    includeInOverall: boolean("include_in_overall").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    uniqueIndex("school_subjects_school_name_unique").on(
      table.schoolId,
      sql`lower(${table.name})`,
    ),
    index("school_subjects_school_active_idx").on(
      table.schoolId,
      table.isActive,
    ),
  ],
);

export const subjectStandardSettingsTable = pgTable(
  "subject_standard_settings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schoolsTable.id, { onDelete: "cascade" }),
    subjectId: uuid("subject_id")
      .notNull()
      .references(() => subjectsTable.id, { onDelete: "cascade" }),
    standardId: uuid("standard_id")
      .notNull()
      .references(() => standardsTable.id, { onDelete: "cascade" }),
    maximumMarks: numeric("maximum_marks", { precision: 8, scale: 2 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    uniqueIndex("subject_standard_settings_subject_standard_unique").on(
      table.subjectId,
      table.standardId,
    ),
    uniqueIndex("subject_standard_settings_school_id_id_unique").on(
      table.schoolId,
      table.id,
    ),
    index("subject_standard_settings_standard_idx").on(table.standardId),
    check(
      "subject_standard_settings_maximum_marks_check",
      sql`${table.maximumMarks} > 0`,
    ),
  ],
);

export const gradeBoundariesTable = pgTable(
  "school_grade_boundaries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schoolsTable.id, { onDelete: "cascade" }),
    grade: gradeCodeEnum("grade").notNull(),
    minimumPercent: numeric("minimum_percent", {
      precision: 5,
      scale: 2,
    }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    uniqueIndex("school_grade_boundaries_school_grade_unique").on(
      table.schoolId,
      table.grade,
    ),
    index("school_grade_boundaries_school_idx").on(table.schoolId),
    check(
      "school_grade_boundaries_percent_check",
      sql`${table.minimumPercent} >= 0 AND ${table.minimumPercent} <= 100`,
    ),
  ],
);

export type ExaminationSettings = {
  /** Hours before the closing time at which allocated teachers are reminded. */
  deadlineReminderHours?: number;
};

export const examinationsTable = pgTable(
  "examinations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schoolsTable.id, { onDelete: "cascade" }),
    academicYearId: uuid("academic_year_id")
      .notNull()
      .references(() => academicYearsTable.id, { onDelete: "restrict" }),
    name: varchar("name", { length: 160 }).notNull(),
    description: text("description"),
    /**
     * Administrative state only. Whether teachers can enter marks right now is
     * derived from this plus the mark-entry window and the current time.
     */
    status: examinationStatusEnum("status").notNull().default("draft"),
    /** Start of the period in which teachers may enter and edit marks. */
    markEntryOpensAt: timestamp("mark_entry_opens_at", { withTimezone: true }),
    /** End of the teacher mark-entry period (not the date students write). */
    markEntryClosesAt: timestamp("mark_entry_closes_at", {
      withTimezone: true,
    }),
    settings: jsonb("settings")
      .$type<ExaminationSettings>()
      .notNull()
      .default({}),
    /** Result and report visibility; independent of mark-entry locking. */
    resultsPublishedAt: timestamp("results_published_at", {
      withTimezone: true,
    }),
    resultsPublishedByUserId: uuid("results_published_by_user_id").references(
      () => usersTable.id,
      { onDelete: "set null" },
    ),
    createdByUserId: uuid("created_by_user_id").references(() => usersTable.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    index("examinations_school_year_idx").on(
      table.schoolId,
      table.academicYearId,
    ),
    index("examinations_school_status_idx").on(table.schoolId, table.status),
    uniqueIndex("examinations_school_year_name_unique").on(
      table.schoolId,
      table.academicYearId,
      sql`lower(${table.name})`,
    ),
    check(
      "examinations_mark_entry_window_check",
      sql`${table.markEntryOpensAt} IS NULL OR ${table.markEntryClosesAt} IS NULL OR ${table.markEntryOpensAt} < ${table.markEntryClosesAt}`,
    ),
  ],
);

export type ExaminationConfigurationSnapshot = {
  subjects: Array<{
    subjectId: string;
    subjectName: string;
    standardId: string;
    standardNumber: number;
    maximumMarks: number;
    isCapa: boolean;
    includeInOverall: boolean;
  }>;
  gradeBoundaries: Array<{ grade: string; minimumPercent: number }>;
  /**
   * Which department each standard belonged to when the examination was
   * created, so later re-assignment of a standard does not change historical
   * department analysis. Absent on snapshots created before analysis existed.
   */
  standardDepartments?: Array<{ standardId: string; departmentId: string | null }>;
};

export const examinationConfigurationSnapshotsTable = pgTable(
  "examination_configuration_snapshots",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schoolsTable.id, { onDelete: "cascade" }),
    examinationId: uuid("examination_id")
      .notNull()
      .references(() => examinationsTable.id, { onDelete: "restrict" }),
    schemaVersion: smallint("schema_version").notNull().default(1),
    configuration: jsonb("configuration")
      .$type<ExaminationConfigurationSnapshot>()
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("examination_configuration_snapshots_exam_unique").on(
      table.examinationId,
    ),
    index("examination_configuration_snapshots_school_idx").on(
      table.schoolId,
      table.createdAt,
    ),
  ],
);

export type Department = typeof departmentsTable.$inferSelect;
export type Standard = typeof standardsTable.$inferSelect;
export type SchoolClass = typeof classesTable.$inferSelect;
export type AcademicYear = typeof academicYearsTable.$inferSelect;
export type Subject = typeof subjectsTable.$inferSelect;
export type SubjectStandardSetting =
  typeof subjectStandardSettingsTable.$inferSelect;
export type GradeBoundary = typeof gradeBoundariesTable.$inferSelect;
export type Examination = typeof examinationsTable.$inferSelect;
export type ExaminationConfigurationSnapshotRow =
  typeof examinationConfigurationSnapshotsTable.$inferSelect;
