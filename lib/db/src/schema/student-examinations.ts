import { sql } from "drizzle-orm";
import {
  check,
  index,
  numeric,
  pgTable,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { academicYearsTable, classesTable, examinationsTable, subjectsTable } from "./academic";
import { gradeCodeEnum } from "./enums";
import { schoolsTable } from "./schools";
import { studentEnrollmentsTable } from "./student-enrollments";
import { studentsTable } from "./students";
import { usersTable } from "./users";

export const studentExamResultsTable = pgTable(
  "student_exam_results",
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
    examinationId: uuid("examination_id")
      .notNull()
      .references(() => examinationsTable.id, { onDelete: "restrict" }),
    subjectId: uuid("subject_id")
      .notNull()
      .references(() => subjectsTable.id, { onDelete: "restrict" }),
    marksAwarded: numeric("marks_awarded", { precision: 8, scale: 2 }).notNull(),
    grade: gradeCodeEnum("grade"),
    recordedAt: timestamp("recorded_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("student_exam_results_exam_enrollment_subject_unique").on(
      table.examinationId,
      table.enrollmentId,
      table.subjectId,
    ),
    index("student_exam_results_school_student_idx").on(
      table.schoolId,
      table.studentId,
      table.academicYearId,
    ),
    check(
      "student_exam_results_nonnegative_marks_check",
      sql`${table.marksAwarded} >= 0`,
    ),
  ],
);

export const examinationTeacherAllocationsTable = pgTable(
  "examination_teacher_allocations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schoolsTable.id, { onDelete: "cascade" }),
    academicYearId: uuid("academic_year_id")
      .notNull()
      .references(() => academicYearsTable.id, { onDelete: "restrict" }),
    examinationId: uuid("examination_id")
      .notNull()
      .references(() => examinationsTable.id, { onDelete: "restrict" }),
    classId: uuid("class_id")
      .notNull()
      .references(() => classesTable.id, { onDelete: "restrict" }),
    teacherUserId: uuid("teacher_user_id")
      .notNull()
      .references(() => usersTable.id, { onDelete: "restrict" }),
    assignedByUserId: uuid("assigned_by_user_id")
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
    // School rule: a class has exactly one allocated teacher per examination.
    uniqueIndex("exam_teacher_allocation_exam_class_unique").on(
      table.examinationId,
      table.classId,
    ),
    index("exam_teacher_allocations_school_exam_idx").on(
      table.schoolId,
      table.examinationId,
    ),
    index("exam_teacher_allocations_teacher_idx").on(
      table.teacherUserId,
      table.examinationId,
    ),
  ],
);

export type StudentExamResult = typeof studentExamResultsTable.$inferSelect;
export type ExaminationTeacherAllocation =
  typeof examinationTeacherAllocationsTable.$inferSelect;
