import { createInsertSchema } from "drizzle-zod";
import {
  index,
  pgTable,
  timestamp,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { z } from "zod/v4";
import { invitationStatusEnum, schoolRoleEnum } from "./enums";
import { schoolsTable } from "./schools";
import { usersTable } from "./users";

export const invitationsTable = pgTable(
  "school_invitations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schoolsTable.id, { onDelete: "restrict" }),
    invitedByUserId: uuid("invited_by_user_id")
      .notNull()
      .references(() => usersTable.id, { onDelete: "restrict" }),
    email: varchar("email", { length: 254 }).notNull(),
    fullName: varchar("full_name", { length: 160 }).notNull(),
    role: schoolRoleEnum("role").notNull(),
    status: invitationStatusEnum("status").notNull().default("pending"),
    clerkInvitationId: varchar("clerk_invitation_id", { length: 191 }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
  },
  (table) => [
    index("school_invitations_email_school_idx").on(table.email, table.schoolId),
    index("school_invitations_status_idx").on(table.status),
  ],
);

export const insertInvitationSchema = createInsertSchema(invitationsTable).omit({
  id: true,
  createdAt: true,
  acceptedAt: true,
});
export type InsertInvitation = z.infer<typeof insertInvitationSchema>;
export type Invitation = typeof invitationsTable.$inferSelect;
