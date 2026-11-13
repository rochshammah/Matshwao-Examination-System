import { createInsertSchema } from "drizzle-zod";
import { jsonb, pgTable, timestamp, uuid, varchar } from "drizzle-orm/pg-core";
import { z } from "zod/v4";
import { schoolsTable } from "./schools";

export const schoolSettingsTable = pgTable("school_settings", {
  id: uuid("id").primaryKey().defaultRandom(),
  schoolId: uuid("school_id")
    .notNull()
    .unique()
    .references(() => schoolsTable.id, { onDelete: "restrict" }),
  timezone: varchar("timezone", { length: 80 })
    .notNull()
    .default("Africa/Gaborone"),
  preferences: jsonb("preferences")
    .$type<Record<string, unknown>>()
    .notNull()
    .default({}),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

export const insertSchoolSettingsSchema = createInsertSchema(schoolSettingsTable).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export type InsertSchoolSettings = z.infer<typeof insertSchoolSettingsSchema>;
export type SchoolSettings = typeof schoolSettingsTable.$inferSelect;
