import { sql } from "drizzle-orm";
import {
  date,
  index,
  integer,
  pgTable,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { studentGenderEnum, studentStatusEnum } from "./enums";
import { schoolsTable } from "./schools";
import { usersTable } from "./users";

export const studentsTable = pgTable(
  "students",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schoolsTable.id, { onDelete: "cascade" }),
    studentNumber: varchar("student_number", { length: 40 }).notNull(),
    fullName: varchar("full_name", { length: 160 }).notNull(),
    gender: studentGenderEnum("gender").notNull(),
    dateOfBirth: date("date_of_birth", { mode: "string" }),
    guardianName: varchar("guardian_name", { length: 160 }),
    guardianContact: varchar("guardian_contact", { length: 100 }),
    guardianRelationship: varchar("guardian_relationship", { length: 80 }),
    status: studentStatusEnum("status").notNull().default("active"),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => usersTable.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    uniqueIndex("students_school_number_unique").on(
      table.schoolId,
      sql`lower(${table.studentNumber})`,
    ),
    index("students_school_name_idx").on(table.schoolId, table.fullName),
    index("students_school_status_idx").on(table.schoolId, table.status),
  ],
);

export const studentNumberCountersTable = pgTable(
  "student_number_counters",
  {
    schoolId: uuid("school_id")
      .primaryKey()
      .references(() => schoolsTable.id, { onDelete: "cascade" }),
    nextNumber: integer("next_number").notNull().default(1),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
);

export const insertStudentSchema = createInsertSchema(studentsTable).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export type InsertStudent = z.infer<typeof insertStudentSchema>;
export type Student = typeof studentsTable.$inferSelect;
