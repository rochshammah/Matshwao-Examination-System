import { createInsertSchema } from "drizzle-zod";
import { timestamp, uniqueIndex, uuid, varchar, pgTable } from "drizzle-orm/pg-core";
import { z } from "zod/v4";
import { schoolStatusEnum } from "./enums";

export const schoolsTable = pgTable(
  "schools",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: varchar("name", { length: 160 }).notNull(),
    slug: varchar("slug", { length: 80 }).notNull(),
    status: schoolStatusEnum("status").notNull().default("active"),
    timezone: varchar("timezone", { length: 80 })
      .notNull()
      .default("Africa/Gaborone"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [uniqueIndex("schools_slug_unique").on(table.slug)],
);

export const insertSchoolSchema = createInsertSchema(schoolsTable).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export type InsertSchool = z.infer<typeof insertSchoolSchema>;
export type School = typeof schoolsTable.$inferSelect;
