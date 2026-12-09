import { and, eq, inArray } from "drizzle-orm";
import {
  db,
  examinationNotificationEventsTable,
  examinationsTable,
  examinationTeacherAllocationsTable,
  membershipsTable,
  notificationsTable,
  schoolsTable,
  usersTable,
} from "@workspace/db";
import {
  describeSchoolDateTime,
  getExaminationPhase,
  reminderHoursFrom,
  SCHOOL_TIMEZONE,
} from "./examinationWindow";

export type Executor = Pick<typeof db, "select" | "selectDistinct" | "insert">;

export type ExaminationNotificationKind =
  | "examination.allocated"
  | "examination.allocation_changed"
  | "examination.allocation_removed"
  | "examination.opened"
  | "examination.deadline_approaching"
  | "examination.deadline_extended"
  | "examination.closed"
  | "examination.reopened";

/** Distinct active users currently allocated to any class of the examination. */
export async function allocatedTeacherIds(
  executor: Executor,
  examinationId: string,
): Promise<string[]> {
  const rows = await executor
    .selectDistinct({ id: examinationTeacherAllocationsTable.teacherUserId })
    .from(examinationTeacherAllocationsTable)
    .innerJoin(
      usersTable,
      eq(examinationTeacherAllocationsTable.teacherUserId, usersTable.id),
    )
    .where(
      and(
        eq(examinationTeacherAllocationsTable.examinationId, examinationId),
        eq(usersTable.status, "active"),
      ),
    );
  return rows.map((row) => row.id);
}

/** Active Super Teachers of a school, who manage its examinations. */
export async function superTeacherIds(
  executor: Executor,
  schoolId: string,
): Promise<string[]> {
  const rows = await executor
    .select({ id: membershipsTable.userId })
    .from(membershipsTable)
    .innerJoin(usersTable, eq(membershipsTable.userId, usersTable.id))
    .where(
      and(
        eq(membershipsTable.schoolId, schoolId),
        eq(membershipsTable.role, "super_teacher"),
        eq(membershipsTable.isActive, true),
        eq(usersTable.status, "active"),
      ),
    );
  return rows.map((row) => row.id);
}

export async function createExaminationNotifications(
  executor: Executor,
  input: {
    examinationId: string;
    userIds: readonly string[];
    kind: ExaminationNotificationKind;
    title: string;
    body: string;
    excludeUserId?: string;
  },
): Promise<number> {
  const recipients = [...new Set(input.userIds)].filter(
    (id) => id !== input.excludeUserId,
  );
  if (recipients.length === 0) return 0;
  await executor.insert(notificationsTable).values(
    recipients.map((userId) => ({
      userId,
      examinationId: input.examinationId,
      kind: input.kind,
      title: input.title.slice(0, 160),
      body: input.body,
    })),
  );
  return recipients.length;
}

export function deadlineText(value: Date, timeZone: string): string {
  return `${describeSchoolDateTime(value, timeZone)} (${timeZone})`;
}

/**
 * Creates the notifications for any time-driven lifecycle events that are due.
 *
 * Idempotent: every event is recorded in `examination_notification_events`
 * under a key that embeds the relevant timestamp, and is only delivered by the
 * caller that wins the unique insert. Because the key contains the closing
 * time, an extension or reopening schedules fresh reminder and closure events
 * for the new deadline while earlier events are not repeated.
 *
 * Runs on a timer and also lazily when examinations are read, so correctness
 * never depends on the timer.
 */
export async function processExaminationLifecycle(
  options: { schoolId?: string; now?: Date } = {},
): Promise<{ delivered: number }> {
  const now = options.now ?? new Date();
  const rows = await db
    .select({
      id: examinationsTable.id,
      schoolId: examinationsTable.schoolId,
      name: examinationsTable.name,
      status: examinationsTable.status,
      opensAt: examinationsTable.markEntryOpensAt,
      closesAt: examinationsTable.markEntryClosesAt,
      settings: examinationsTable.settings,
      timezone: schoolsTable.timezone,
    })
    .from(examinationsTable)
    .innerJoin(schoolsTable, eq(examinationsTable.schoolId, schoolsTable.id))
    .where(
      options.schoolId
        ? and(
            eq(examinationsTable.status, "active"),
            eq(examinationsTable.schoolId, options.schoolId),
          )
        : eq(examinationsTable.status, "active"),
    );

  let delivered = 0;
  for (const exam of rows) {
    if (!exam.opensAt || !exam.closesAt) continue;
    const timeZone = exam.timezone || SCHOOL_TIMEZONE;
    const phase = getExaminationPhase(
      {
        status: exam.status,
        markEntryOpensAt: exam.opensAt,
        markEntryClosesAt: exam.closesAt,
      },
      now,
    );

    type Due = {
      key: string;
      kind: ExaminationNotificationKind;
      title: string;
      body: string;
      includeManagers: boolean;
    };
    const due: Due[] = [];
    const closesText = deadlineText(exam.closesAt, timeZone);

    if (phase === "open") {
      due.push({
        key: `opened:${exam.opensAt.toISOString()}`,
        kind: "examination.opened",
        title: `Mark entry is open: ${exam.name}`,
        body: `You can now enter marks for your allocated classes in ${exam.name}. Mark entry closes on ${closesText}.`,
        includeManagers: false,
      });
      const reminderMs = reminderHoursFrom(exam.settings ?? {}) * 3_600_000;
      if (exam.closesAt.getTime() - now.getTime() <= reminderMs) {
        due.push({
          key: `deadline_approaching:${exam.closesAt.toISOString()}`,
          kind: "examination.deadline_approaching",
          title: `Mark-entry deadline approaching: ${exam.name}`,
          body: `Mark entry for ${exam.name} closes on ${closesText}. Complete and check your marks before then.`,
          includeManagers: false,
        });
      }
    } else if (phase === "closed") {
      due.push({
        key: `closed:${exam.closesAt.toISOString()}`,
        kind: "examination.closed",
        title: `Mark entry closed: ${exam.name}`,
        body: `Mark entry for ${exam.name} closed on ${closesText}. Marks can no longer be entered or edited unless a Super Teacher reopens it.`,
        includeManagers: true,
      });
    }

    for (const event of due) {
      const sent = await db.transaction(async (tx) => {
        const inserted = await tx
          .insert(examinationNotificationEventsTable)
          .values({
            schoolId: exam.schoolId,
            examinationId: exam.id,
            eventKey: event.key,
          })
          .onConflictDoNothing()
          .returning({ id: examinationNotificationEventsTable.id });
        if (inserted.length === 0) return 0;
        const userIds = await allocatedTeacherIds(tx, exam.id);
        if (event.includeManagers) {
          userIds.push(...(await superTeacherIds(tx, exam.schoolId)));
        }
        return createExaminationNotifications(tx, {
          examinationId: exam.id,
          userIds,
          kind: event.kind,
          title: event.title,
          body: event.body,
        });
      });
      delivered += sent;
    }
  }
  return { delivered };
}

/** Looks up the display names needed to word class/teacher notifications. */
export async function userNames(
  executor: Executor,
  ids: readonly string[],
): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const rows = await executor
    .select({ id: usersTable.id, fullName: usersTable.fullName })
    .from(usersTable)
    .where(inArray(usersTable.id, [...ids]));
  return new Map(rows.map((row) => [row.id, row.fullName]));
}
