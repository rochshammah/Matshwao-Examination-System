import {
  index,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { classesTable, examinationsTable, subjectsTable } from "./academic";
import { deadlineChangeKindEnum } from "./enums";
import { schoolsTable } from "./schools";
import { usersTable } from "./users";

/** Classes that participate in an examination (standards are derived). */
export const examinationClassesTable = pgTable(
  "examination_classes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schoolsTable.id, { onDelete: "cascade" }),
    examinationId: uuid("examination_id")
      .notNull()
      .references(() => examinationsTable.id, { onDelete: "cascade" }),
    classId: uuid("class_id")
      .notNull()
      .references(() => classesTable.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("examination_classes_exam_class_unique").on(
      table.examinationId,
      table.classId,
    ),
    index("examination_classes_school_idx").on(table.schoolId),
  ],
);

/** Subjects that participate in an examination. */
export const examinationSubjectsTable = pgTable(
  "examination_subjects",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schoolsTable.id, { onDelete: "cascade" }),
    examinationId: uuid("examination_id")
      .notNull()
      .references(() => examinationsTable.id, { onDelete: "cascade" }),
    subjectId: uuid("subject_id")
      .notNull()
      .references(() => subjectsTable.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("examination_subjects_exam_subject_unique").on(
      table.examinationId,
      table.subjectId,
    ),
    index("examination_subjects_school_idx").on(table.schoolId),
  ],
);

/** Append-only history of mark-entry deadline extensions and reopenings. */
export const examinationDeadlineChangesTable = pgTable(
  "examination_deadline_changes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schoolsTable.id, { onDelete: "cascade" }),
    examinationId: uuid("examination_id")
      .notNull()
      .references(() => examinationsTable.id, { onDelete: "cascade" }),
    kind: deadlineChangeKindEnum("kind").notNull(),
    previousClosesAt: timestamp("previous_closes_at", {
      withTimezone: true,
    }).notNull(),
    newClosesAt: timestamp("new_closes_at", { withTimezone: true }).notNull(),
    reason: text("reason").notNull(),
    changedByUserId: uuid("changed_by_user_id")
      .notNull()
      .references(() => usersTable.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("examination_deadline_changes_exam_idx").on(
      table.examinationId,
      table.createdAt,
    ),
  ],
);

/**
 * Idempotency ledger for time-driven notifications. The event key embeds the
 * relevant timestamp, so an extension or reopening produces new events.
 */
export const examinationNotificationEventsTable = pgTable(
  "examination_notification_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schoolsTable.id, { onDelete: "cascade" }),
    examinationId: uuid("examination_id")
      .notNull()
      .references(() => examinationsTable.id, { onDelete: "cascade" }),
    eventKey: varchar("event_key", { length: 160 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("examination_notification_events_unique").on(
      table.examinationId,
      table.eventKey,
    ),
  ],
);

export type ExaminationClass = typeof examinationClassesTable.$inferSelect;
export type ExaminationSubject = typeof examinationSubjectsTable.$inferSelect;
export type ExaminationDeadlineChange =
  typeof examinationDeadlineChangesTable.$inferSelect;
