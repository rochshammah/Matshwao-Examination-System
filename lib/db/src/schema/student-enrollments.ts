import {
  date,
  index,
  pgTable,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import {
  academicYearsTable,
  classesTable,
  standardsTable,
} from "./academic";
import {
  enrollmentProgressionEnum,
  enrollmentStatusEnum,
} from "./enums";
import { schoolsTable } from "./schools";
import { studentsTable } from "./students";
import { usersTable } from "./users";

export const studentEnrollmentsTable = pgTable(
  "student_enrollments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schoolsTable.id, { onDelete: "cascade" }),
    studentId: uuid("student_id")
      .notNull()
      .references(() => studentsTable.id, { onDelete: "restrict" }),
    academicYearId: uuid("academic_year_id")
      .notNull()
      .references(() => academicYearsTable.id, { onDelete: "restrict" }),
    standardId: uuid("standard_id")
      .notNull()
      .references(() => standardsTable.id, { onDelete: "restrict" }),
    classId: uuid("class_id")
      .notNull()
      .references(() => classesTable.id, { onDelete: "restrict" }),
    status: enrollmentStatusEnum("status").notNull().default("active"),
    progression: enrollmentProgressionEnum("progression")
      .notNull()
      .default("initial"),
    enrolledOn: date("enrolled_on", { mode: "string" }).notNull(),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => usersTable.id, { onDelete: "restrict" }),
    notes: varchar("notes", { length: 500 }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    uniqueIndex("student_enrollments_school_student_year_unique").on(
      table.schoolId,
      table.studentId,
      table.academicYearId,
    ),
    index("student_enrollments_school_year_idx").on(
      table.schoolId,
      table.academicYearId,
      table.status,
    ),
    index("student_enrollments_student_idx").on(
      table.schoolId,
      table.studentId,
    ),
  ],
);

export const studentClassTransfersTable = pgTable(
  "student_class_transfers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schoolsTable.id, { onDelete: "cascade" }),
    studentId: uuid("student_id")
      .notNull()
      .references(() => studentsTable.id, { onDelete: "restrict" }),
    enrollmentId: uuid("enrollment_id")
      .notNull()
      .references(() => studentEnrollmentsTable.id, { onDelete: "restrict" }),
    academicYearId: uuid("academic_year_id")
      .notNull()
      .references(() => academicYearsTable.id, { onDelete: "restrict" }),
    previousStandardId: uuid("previous_standard_id")
      .notNull()
      .references(() => standardsTable.id, { onDelete: "restrict" }),
    previousClassId: uuid("previous_class_id")
      .notNull()
      .references(() => classesTable.id, { onDelete: "restrict" }),
    newStandardId: uuid("new_standard_id")
      .notNull()
      .references(() => standardsTable.id, { onDelete: "restrict" }),
    newClassId: uuid("new_class_id")
      .notNull()
      .references(() => classesTable.id, { onDelete: "restrict" }),
    effectiveOn: date("effective_on", { mode: "string" }).notNull(),
    reason: varchar("reason", { length: 500 }),
    changedByUserId: uuid("changed_by_user_id")
      .notNull()
      .references(() => usersTable.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("student_class_transfers_school_student_idx").on(
      table.schoolId,
      table.studentId,
      table.createdAt,
    ),
    index("student_class_transfers_enrollment_idx").on(table.enrollmentId),
  ],
);

export const insertStudentEnrollmentSchema = createInsertSchema(
  studentEnrollmentsTable,
).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export type InsertStudentEnrollment = z.infer<
  typeof insertStudentEnrollmentSchema
>;
export type StudentEnrollment = typeof studentEnrollmentsTable.$inferSelect;
export type StudentClassTransfer = typeof studentClassTransfersTable.$inferSelect;

