import { and, count, eq } from "drizzle-orm";
import {
  academicYearsTable,
  auditLogsTable,
  db,
  examinationClassesTable,
  examinationDeadlineChangesTable,
  examinationSubjectsTable,
  examinationsTable,
  schoolsTable,
} from "@workspace/db";
import type { Examination, ExaminationSettings } from "@workspace/db";
import {
  createExaminationWithConfigurationSnapshot,
  replaceDraftExaminationParticipation,
  type SubjectOverride,
} from "./academicSnapshot";
import { ExaminationError } from "./examinationErrors";
import {
  allocatedTeacherIds,
  createExaminationNotifications,
  deadlineText,
  superTeacherIds,
} from "./examinationNotifications";
import {
  getExaminationPhase,
  normalizeReason,
  SCHOOL_TIMEZONE,
  validateDeadlineChange,
  validateExaminationWindow,
  type DeadlineChangeKind,
  type ExaminationStatus,
} from "./examinationWindow";

export type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export function isUniqueViolation(error: unknown): boolean {
  const candidate = error as { code?: string; cause?: { code?: string } };
  return candidate?.code === "23505" || candidate?.cause?.code === "23505";
}

function validateName(name: string): string {
  const trimmed = name.trim().replace(/\s+/g, " ");
  if (trimmed.length < 2 || trimmed.length > 160) {
    throw new ExaminationError(
      "validation",
      "The examination name must be between 2 and 160 characters.",
    );
  }
  return trimmed;
}

function validateSettings(settings: ExaminationSettings | undefined): ExaminationSettings {
  const hours = settings?.deadlineReminderHours;
  if (hours === undefined) return {};
  if (!Number.isInteger(hours) || hours < 1 || hours > 720) {
    throw new ExaminationError(
      "validation",
      "The deadline reminder must be a whole number of hours between 1 and 720.",
    );
  }
  return { deadlineReminderHours: hours };
}

/** Loads and row-locks an examination, scoped to the school in the request path. */
export async function lockExamination(
  tx: Transaction,
  schoolId: string,
  examinationId: string,
): Promise<Examination & { timezone: string }> {
  const [row] = await tx
    .select({ examination: examinationsTable, timezone: schoolsTable.timezone })
    .from(examinationsTable)
    .innerJoin(schoolsTable, eq(examinationsTable.schoolId, schoolsTable.id))
    .where(
      and(
        eq(examinationsTable.id, examinationId),
        eq(examinationsTable.schoolId, schoolId),
      ),
    )
    .for("update", { of: examinationsTable })
    .limit(1);
  if (!row) throw new ExaminationError("not_found", "Examination not found.");
  return { ...row.examination, timezone: row.timezone || SCHOOL_TIMEZONE };
}

async function writeAudit(
  tx: Transaction,
  input: {
    actorUserId: string;
    schoolId: string;
    action: string;
    targetType?: string;
    targetId: string;
    targetName: string;
    metadata?: Record<string, unknown>;
  },
) {
  await tx.insert(auditLogsTable).values({
    actorUserId: input.actorUserId,
    schoolId: input.schoolId,
    action: input.action,
    targetType: input.targetType ?? "examination",
    targetId: input.targetId,
    targetName: input.targetName,
    metadata: input.metadata ?? {},
  });
}

export { writeAudit };

export type CreateExaminationInput = {
  schoolId: string;
  actorUserId: string;
  academicYearId: string;
  name: string;
  description?: string | null;
  markEntryOpensAt: Date;
  markEntryClosesAt: Date;
  settings?: ExaminationSettings;
  classIds: string[];
  subjectIds?: string[];
  subjectOverrides?: SubjectOverride[];
};

export async function createExamination(input: CreateExaminationInput) {
  const name = validateName(input.name);
  const windowError = validateExaminationWindow(
    input.markEntryOpensAt,
    input.markEntryClosesAt,
  );
  if (windowError) throw new ExaminationError("validation", windowError);
  const settings = validateSettings(input.settings);
  const description = input.description?.trim() || null;
  if (description && description.length > 2000) {
    throw new ExaminationError(
      "validation",
      "The description must be at most 2000 characters.",
    );
  }

  try {
    const created = await createExaminationWithConfigurationSnapshot({
      schoolId: input.schoolId,
      academicYearId: input.academicYearId,
      name,
      description,
      status: "draft",
      markEntryOpensAt: input.markEntryOpensAt,
      markEntryClosesAt: input.markEntryClosesAt,
      settings,
      classIds: input.classIds,
      subjectIds: input.subjectIds,
      subjectOverrides: input.subjectOverrides,
      createdByUserId: input.actorUserId,
    });
    await db.insert(auditLogsTable).values({
      actorUserId: input.actorUserId,
      schoolId: input.schoolId,
      action: "examination.created",
      targetType: "examination",
      targetId: created.examination.id,
      targetName: created.examination.name,
      metadata: {
        academicYearId: input.academicYearId,
        markEntryOpensAt: input.markEntryOpensAt.toISOString(),
        markEntryClosesAt: input.markEntryClosesAt.toISOString(),
        classCount: input.classIds.length,
      },
    });
    return created.examination;
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new ExaminationError(
        "conflict",
        "An examination with that name already exists in this academic year.",
      );
    }
    throw error;
  }
}

export type UpdateExaminationInput = {
  schoolId: string;
  examinationId: string;
  actorUserId: string;
  name?: string;
  description?: string | null;
  markEntryOpensAt?: Date;
  markEntryClosesAt?: Date;
  settings?: ExaminationSettings;
  classIds?: string[];
  subjectIds?: string[];
  subjectOverrides?: SubjectOverride[];
  now?: Date;
};

export async function updateExamination(input: UpdateExaminationInput) {
  const now = input.now ?? new Date();
  try {
    return await db.transaction(async (tx) => {
      const exam = await lockExamination(tx, input.schoolId, input.examinationId);
      const phase = getExaminationPhase(exam, now);
      if (phase === "archived") {
        throw new ExaminationError(
          "conflict",
          "An archived examination cannot be edited.",
        );
      }

      const changes: Record<string, unknown> = {};
      const set: Partial<typeof examinationsTable.$inferInsert> = {};

      if (input.name !== undefined) {
        const name = validateName(input.name);
        if (name !== exam.name) {
          set.name = name;
          changes.name = { from: exam.name, to: name };
        }
      }
      if (input.description !== undefined) {
        const description = input.description?.trim() || null;
        if ((description?.length ?? 0) > 2000) {
          throw new ExaminationError(
            "validation",
            "The description must be at most 2000 characters.",
          );
        }
        if (description !== exam.description) {
          set.description = description;
          changes.description = true;
        }
      }
      if (input.settings !== undefined) {
        set.settings = validateSettings(input.settings);
        changes.settings = set.settings;
      }

      if (
        input.markEntryOpensAt !== undefined ||
        input.markEntryClosesAt !== undefined
      ) {
        if (phase === "open" || phase === "closed") {
          throw new ExaminationError(
            "conflict",
            phase === "open"
              ? "Mark entry is already open. Use Extend deadline to change the closing time."
              : "Mark entry has closed. Use Reopen to allow further mark entry.",
          );
        }
        const opensAt = input.markEntryOpensAt ?? exam.markEntryOpensAt;
        const closesAt = input.markEntryClosesAt ?? exam.markEntryClosesAt;
        if (!opensAt || !closesAt) {
          throw new ExaminationError(
            "validation",
            "Provide both the opening and closing times.",
          );
        }
        const windowError = validateExaminationWindow(opensAt, closesAt);
        if (windowError) throw new ExaminationError("validation", windowError);
        if (exam.status === "active" && closesAt.getTime() <= now.getTime()) {
          throw new ExaminationError(
            "validation",
            "The closing time must be in the future for an active examination.",
          );
        }
        set.markEntryOpensAt = opensAt;
        set.markEntryClosesAt = closesAt;
        changes.markEntryWindow = {
          previousOpensAt: exam.markEntryOpensAt?.toISOString() ?? null,
          previousClosesAt: exam.markEntryClosesAt?.toISOString() ?? null,
          newOpensAt: opensAt.toISOString(),
          newClosesAt: closesAt.toISOString(),
        };
      }

      const participationChange =
        input.classIds !== undefined ||
        input.subjectIds !== undefined ||
        input.subjectOverrides !== undefined;
      if (participationChange) {
        if (exam.status !== "draft") {
          throw new ExaminationError(
            "conflict",
            "Participating classes and subjects can only be changed while the examination is a draft.",
          );
        }
        if (input.classIds === undefined) {
          throw new ExaminationError(
            "validation",
            "Provide the full list of participating classes when changing participation.",
          );
        }
        await replaceDraftExaminationParticipation(tx, {
          schoolId: input.schoolId,
          examinationId: exam.id,
          classIds: input.classIds,
          subjectIds: input.subjectIds,
          subjectOverrides: input.subjectOverrides,
        });
        changes.participation = { classCount: input.classIds.length };
      }

      if (Object.keys(changes).length === 0) return exam;
      const [updated] = await tx
        .update(examinationsTable)
        .set(set)
        .where(eq(examinationsTable.id, exam.id))
        .returning();
      await writeAudit(tx, {
        actorUserId: input.actorUserId,
        schoolId: input.schoolId,
        action: "examination.updated",
        targetId: exam.id,
        targetName: updated?.name ?? exam.name,
        metadata: changes,
      });
      return updated ?? exam;
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new ExaminationError(
        "conflict",
        "An examination with that name already exists in this academic year.",
      );
    }
    throw error;
  }
}

export async function setExaminationStatus(input: {
  schoolId: string;
  examinationId: string;
  actorUserId: string;
  status: ExaminationStatus;
  now?: Date;
}) {
  const now = input.now ?? new Date();
  return db.transaction(async (tx) => {
    const exam = await lockExamination(tx, input.schoolId, input.examinationId);
    const phase = getExaminationPhase(exam, now);
    if (exam.status === input.status) return exam;
    if (exam.status === "archived") {
      throw new ExaminationError(
        "conflict",
        "An archived examination cannot be changed.",
      );
    }

    if (input.status === "active") {
      if (!exam.markEntryOpensAt || !exam.markEntryClosesAt) {
        throw new ExaminationError(
          "validation",
          "Set the mark-entry opening and closing times before activating.",
        );
      }
      if (exam.markEntryClosesAt.getTime() <= now.getTime()) {
        throw new ExaminationError(
          "validation",
          "The mark-entry closing time has already passed. Edit the dates before activating.",
        );
      }
      const [classTotal] = await tx
        .select({ value: count() })
        .from(examinationClassesTable)
        .where(eq(examinationClassesTable.examinationId, exam.id));
      const [subjectTotal] = await tx
        .select({ value: count() })
        .from(examinationSubjectsTable)
        .where(eq(examinationSubjectsTable.examinationId, exam.id));
      if (!classTotal?.value || !subjectTotal?.value) {
        throw new ExaminationError(
          "validation",
          "Choose participating classes and subjects before activating.",
        );
      }
    }
    if (input.status === "draft" && phase !== "upcoming") {
      throw new ExaminationError(
        "conflict",
        "Only an examination that has not opened yet can return to draft.",
      );
    }

    const [updated] = await tx
      .update(examinationsTable)
      .set({ status: input.status })
      .where(eq(examinationsTable.id, exam.id))
      .returning();
    await writeAudit(tx, {
      actorUserId: input.actorUserId,
      schoolId: input.schoolId,
      action: `examination.${input.status === "active" ? "activated" : input.status === "archived" ? "archived" : "returned_to_draft"}`,
      targetId: exam.id,
      targetName: exam.name,
      metadata: { previousStatus: exam.status, newStatus: input.status },
    });
    return updated ?? exam;
  });
}

/**
 * Extends the deadline of an upcoming/open examination, or reopens a closed
 * one. Both need a reason, are recorded in `examination_deadline_changes` and
 * the audit log, and notify allocated teachers and the school's Super Teachers.
 */
export async function changeMarkEntryDeadline(input: {
  kind: DeadlineChangeKind;
  schoolId: string;
  examinationId: string;
  actorUserId: string;
  newClosesAt: Date;
  reason: string;
  now?: Date;
}) {
  const now = input.now ?? new Date();
  const reason = normalizeReason(input.reason);
  return db.transaction(async (tx) => {
    const exam = await lockExamination(tx, input.schoolId, input.examinationId);
    const phase = getExaminationPhase(exam, now);
    const error = validateDeadlineChange({
      kind: input.kind,
      phase,
      previousClosesAt: exam.markEntryClosesAt,
      newClosesAt: input.newClosesAt,
      reason,
      now,
    });
    if (error) {
      throw new ExaminationError(
        phase === "archived" ? "conflict" : "validation",
        error,
      );
    }
    const previousClosesAt = exam.markEntryClosesAt!;

    const [change] = await tx
      .insert(examinationDeadlineChangesTable)
      .values({
        schoolId: input.schoolId,
        examinationId: exam.id,
        kind: input.kind,
        previousClosesAt,
        newClosesAt: input.newClosesAt,
        reason,
        changedByUserId: input.actorUserId,
        createdAt: now,
      })
      .returning();
    await tx
      .update(examinationsTable)
      .set({ markEntryClosesAt: input.newClosesAt })
      .where(eq(examinationsTable.id, exam.id));

    const verb = input.kind === "extension" ? "deadline_extended" : "reopened";
    await writeAudit(tx, {
      actorUserId: input.actorUserId,
      schoolId: input.schoolId,
      action: `examination.${verb}`,
      targetId: exam.id,
      targetName: exam.name,
      metadata: {
        previousClosesAt: previousClosesAt.toISOString(),
        newClosesAt: input.newClosesAt.toISOString(),
        reason,
      },
    });

    const recipients = [
      ...(await allocatedTeacherIds(tx, exam.id)),
      ...(await superTeacherIds(tx, input.schoolId)),
    ];
    const until = deadlineText(input.newClosesAt, exam.timezone);
    await createExaminationNotifications(tx, {
      examinationId: exam.id,
      userIds: recipients,
      excludeUserId: input.actorUserId,
      kind:
        input.kind === "extension"
          ? "examination.deadline_extended"
          : "examination.reopened",
      title:
        input.kind === "extension"
          ? `Deadline extended: ${exam.name}`
          : `Mark entry reopened: ${exam.name}`,
      body:
        input.kind === "extension"
          ? `Mark entry for ${exam.name} now closes on ${until}. Reason: ${reason}`
          : `Mark entry for ${exam.name} has been reopened and now closes on ${until}. Reason: ${reason}`,
    });
    return { change: change!, examinationName: exam.name };
  });
}

/** Publishes or hides results and analytical reports; independent of mark-entry locking. */
export async function setResultsPublication(input: {
  schoolId: string;
  examinationId: string;
  actorUserId: string;
  published: boolean;
  now?: Date;
}) {
  const now = input.now ?? new Date();
  return db.transaction(async (tx) => {
    const exam = await lockExamination(tx, input.schoolId, input.examinationId);
    const alreadyPublished = exam.resultsPublishedAt !== null;
    if (alreadyPublished === input.published) return exam;
    const [updated] = await tx
      .update(examinationsTable)
      .set({
        resultsPublishedAt: input.published ? now : null,
        resultsPublishedByUserId: input.published ? input.actorUserId : null,
      })
      .where(eq(examinationsTable.id, exam.id))
      .returning();
    await writeAudit(tx, {
      actorUserId: input.actorUserId,
      schoolId: input.schoolId,
      action: input.published
        ? "examination.results_published"
        : "examination.results_hidden",
      targetId: exam.id,
      targetName: exam.name,
    });
    return updated ?? exam;
  });
}

/** True when the school's results for this examination are visible to non-managers. */
export function areResultsVisible(exam: Pick<Examination, "resultsPublishedAt">) {
  return exam.resultsPublishedAt !== null;
}

export async function assertAcademicYearInSchool(
  schoolId: string,
  academicYearId: string,
) {
  const [year] = await db
    .select({ id: academicYearsTable.id })
    .from(academicYearsTable)
    .where(
      and(
        eq(academicYearsTable.id, academicYearId),
        eq(academicYearsTable.schoolId, schoolId),
      ),
    )
    .limit(1);
  if (!year) {
    throw new ExaminationError(
      "validation",
      "The academic year does not belong to this school.",
    );
  }
}
