import {
  boolean,
  index,
  jsonb,
  numeric,
  integer,
  pgTable,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { subjectsTable } from "./academic";
import {
  alertDirectionEnum,
  alertLevelEnum,
  alertMetricEnum,
  alertSeverityEnum,
} from "./enums";
import { schoolsTable } from "./schools";
import { usersTable } from "./users";

/**
 * Which grades make up the AB, ABC and DEU bands. Reporting conventions differ
 * between schools, so the initial definitions (AB = A,B; ABC = A,B,C;
 * DEU = D,E,U) are configurable. A school with no row uses the defaults.
 */
export type GradeGroupSettings = { ab: string[]; abc: string[]; deu: string[] };

export const schoolAnalysisSettingsTable = pgTable(
  "school_analysis_settings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schoolsTable.id, { onDelete: "cascade" }),
    gradeGroups: jsonb("grade_groups").$type<GradeGroupSettings>().notNull(),
    updatedByUserId: uuid("updated_by_user_id").references(() => usersTable.id, {
      onDelete: "set null",
    }),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [uniqueIndex("school_analysis_settings_school_unique").on(table.schoolId)],
);

/**
 * Thresholds chosen by the Super Teacher. Nothing is seeded: with no rules
 * there are no alerts.
 */
export const performanceAlertRulesTable = pgTable(
  "performance_alert_rules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schoolsTable.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 120 }).notNull(),
    metric: alertMetricEnum("metric").notNull(),
    direction: alertDirectionEnum("direction").notNull(),
    /** A percentage, 0 to 100. */
    threshold: numeric("threshold", { precision: 5, scale: 2 }).notNull(),
    /** Where the rule is evaluated: every class, every standard, every department, or the whole school. */
    level: alertLevelEnum("level").notNull(),
    /** Limits a subject metric to one subject; NULL means every subject. Ignored for overall metrics. */
    subjectId: uuid("subject_id").references(() => subjectsTable.id, { onDelete: "restrict" }),
    /** Groups with fewer assessed students than this never raise the alert (avoids noise from tiny groups). */
    minimumAssessed: integer("minimum_assessed").notNull().default(1),
    severity: alertSeverityEnum("severity").notNull().default("warning"),
    isActive: boolean("is_active").notNull().default(true),
    createdByUserId: uuid("created_by_user_id").references(() => usersTable.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [index("performance_alert_rules_school_idx").on(table.schoolId, table.isActive)],
);

export type PerformanceAlertRule = typeof performanceAlertRulesTable.$inferSelect;
