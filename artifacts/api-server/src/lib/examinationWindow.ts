/**
 * Pure rules for the examination mark-entry window.
 *
 * The opening and closing times are NOT the dates students write the
 * examination. They bound the period in which teachers may enter and edit
 * marks. The phase is always derived from the stored times and the current
 * instant, so the lock after the closing time is automatic and needs no
 * background job to take effect.
 */

export const SCHOOL_TIMEZONE = "Africa/Gaborone";
export const DEFAULT_DEADLINE_REMINDER_HOURS = 48;
export const MIN_REASON_LENGTH = 5;
export const MAX_REASON_LENGTH = 1000;

export type ExaminationStatus = "draft" | "active" | "archived";
export type ExaminationPhase =
  | "draft"
  | "upcoming"
  | "open"
  | "closed"
  | "archived";

export type ExaminationWindow = {
  status: ExaminationStatus;
  markEntryOpensAt: Date | null;
  markEntryClosesAt: Date | null;
};

/**
 * Derives the phase at `now`. The opening instant is inclusive and the closing
 * instant is exclusive: at exactly `closesAt` marks can no longer be entered.
 */
export function getExaminationPhase(
  examination: ExaminationWindow,
  now: Date,
): ExaminationPhase {
  if (examination.status === "archived") return "archived";
  if (examination.status === "draft") return "draft";
  const { markEntryOpensAt: opensAt, markEntryClosesAt: closesAt } =
    examination;
  // An active examination without a complete window can never accept marks.
  if (!opensAt || !closesAt) return "draft";
  if (now.getTime() < opensAt.getTime()) return "upcoming";
  if (now.getTime() >= closesAt.getTime()) return "closed";
  return "open";
}

export function validateExaminationWindow(
  opensAt: Date,
  closesAt: Date,
): string | null {
  if (Number.isNaN(opensAt.getTime()) || Number.isNaN(closesAt.getTime())) {
    return "Enter valid mark-entry opening and closing dates and times.";
  }
  if (opensAt.getTime() >= closesAt.getTime()) {
    return "The mark-entry closing time must be after the opening time.";
  }
  return null;
}

export type MarkEntryDenialCode =
  | "not_allocated"
  | "class_not_in_examination"
  | "examination_not_active"
  | "not_yet_open"
  | "closed";

export type MarkEntryDecision =
  | { allowed: true; phase: "open" }
  | {
      allowed: false;
      code: MarkEntryDenialCode;
      message: string;
      phase: ExaminationPhase;
    };

/**
 * The single decision the backend uses to allow or refuse teacher mark entry.
 * Only the teacher allocated to the class for this examination, during the
 * open window, may enter or edit marks for that class.
 */
export function decideMarkEntryAccess(input: {
  phase: ExaminationPhase;
  classParticipates: boolean;
  isAllocatedTeacher: boolean;
}): MarkEntryDecision {
  const { phase } = input;
  if (!input.classParticipates) {
    return {
      allowed: false,
      code: "class_not_in_examination",
      message: "This class does not take part in the examination.",
      phase,
    };
  }
  if (!input.isAllocatedTeacher) {
    return {
      allowed: false,
      code: "not_allocated",
      message: "You are not allocated to this class for this examination.",
      phase,
    };
  }
  switch (phase) {
    case "open":
      return { allowed: true, phase };
    case "upcoming":
      return {
        allowed: false,
        code: "not_yet_open",
        message: "Mark entry has not opened yet for this examination.",
        phase,
      };
    case "closed":
      return {
        allowed: false,
        code: "closed",
        message:
          "Mark entry for this examination is closed. Ask a Super Teacher to extend or reopen it.",
        phase,
      };
    default:
      return {
        allowed: false,
        code: "examination_not_active",
        message: "This examination is not active for mark entry.",
        phase,
      };
  }
}

export type DeadlineChangeKind = "extension" | "reopening";

export function normalizeReason(reason: string): string {
  return reason.trim().replace(/\s+/g, " ");
}

/**
 * Validates an extension (examination still upcoming or open) or a reopening
 * (examination already closed). Both require a reason and a new deadline that
 * lies in the future and after the previous deadline.
 */
export function validateDeadlineChange(input: {
  kind: DeadlineChangeKind;
  phase: ExaminationPhase;
  previousClosesAt: Date | null;
  newClosesAt: Date;
  reason: string;
  now: Date;
}): string | null {
  const reason = normalizeReason(input.reason);
  if (reason.length < MIN_REASON_LENGTH) {
    return `Give a reason of at least ${MIN_REASON_LENGTH} characters.`;
  }
  if (reason.length > MAX_REASON_LENGTH) {
    return `The reason must be at most ${MAX_REASON_LENGTH} characters.`;
  }
  if (Number.isNaN(input.newClosesAt.getTime())) {
    return "Enter a valid new closing date and time.";
  }
  if (input.phase === "archived") {
    return "An archived examination cannot be changed.";
  }
  if (input.phase === "draft") {
    return "Activate the examination before changing its deadline; edit the dates directly while it is a draft.";
  }
  if (input.kind === "extension" && input.phase === "closed") {
    return "This examination is already closed. Reopen it instead of extending it.";
  }
  if (input.kind === "reopening" && input.phase !== "closed") {
    return "Only a closed examination can be reopened. Extend the deadline instead.";
  }
  if (!input.previousClosesAt) {
    return "The examination has no existing closing time.";
  }
  if (input.newClosesAt.getTime() <= input.now.getTime()) {
    return "The new closing time must be in the future.";
  }
  if (input.newClosesAt.getTime() <= input.previousClosesAt.getTime()) {
    return "The new closing time must be later than the current closing time.";
  }
  return null;
}

// ---------------------------------------------------------------------------
// Time zone handling (no external dependency; Africa/Gaborone is UTC+2, no DST)
// ---------------------------------------------------------------------------

const LOCAL_DATE_TIME =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?\s*(Z|[+-]\d{2}(?::?\d{2})?)?$/i;

function zoneOffsetMs(utcMs: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(utcMs));
  const value = (type: string) =>
    Number(parts.find((part) => part.type === type)?.value);
  const asUtc = Date.UTC(
    value("year"),
    value("month") - 1,
    value("day"),
    value("hour"),
    value("minute"),
    value("second"),
  );
  return asUtc - Math.floor(utcMs / 1000) * 1000;
}

/**
 * Parses a date and time entered by a school user.
 *
 * - `2026-06-01T08:00` (no offset) is wall-clock time in the school's time zone.
 * - A trailing `Z` or `+02:00` style offset is treated as an exact instant.
 *
 * Returns `null` for anything that is not a real calendar date and time.
 */
export function parseSchoolDateTime(
  input: string,
  timeZone: string = SCHOOL_TIMEZONE,
): Date | null {
  const match = LOCAL_DATE_TIME.exec(input.trim());
  if (!match) return null;
  const [, y, mo, d, h, mi, s = "0", zone] = match;
  const year = Number(y);
  const month = Number(mo);
  const day = Number(d);
  const hour = Number(h);
  const minute = Number(mi);
  const second = Number(s);
  const wall = Date.UTC(year, month - 1, day, hour, minute, second);
  const check = new Date(wall);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  ) {
    return null;
  }

  if (zone) {
    if (zone.toUpperCase() === "Z") return new Date(wall);
    const sign = zone.startsWith("-") ? -1 : 1;
    const digits = zone.slice(1).replace(":", "");
    const offsetHours = Number(digits.slice(0, 2));
    const offsetMinutes = Number(digits.slice(2) || "0");
    if (offsetHours > 14 || offsetMinutes > 59) return null;
    return new Date(wall - sign * (offsetHours * 60 + offsetMinutes) * 60_000);
  }

  // Resolve the wall-clock time to an instant in the school's zone. Two
  // passes cover zones whose offset changes near the requested time.
  let instant = wall - zoneOffsetMs(wall, timeZone);
  instant = wall - zoneOffsetMs(instant, timeZone);
  return new Date(instant);
}

/** Formats an instant as `YYYY-MM-DD HH:mm` in the given time zone. */
export function formatSchoolDateTime(
  value: Date,
  timeZone: string = SCHOOL_TIMEZONE,
): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(value);
  const part = (type: string) =>
    parts.find((item) => item.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")} ${part("hour")}:${part("minute")}`;
}

/** Human-readable form used inside notification text, e.g. `12 Jun 2026, 16:30`. */
export function describeSchoolDateTime(
  value: Date,
  timeZone: string = SCHOOL_TIMEZONE,
): string {
  return `${new Intl.DateTimeFormat("en-GB", {
    timeZone,
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(value)}`;
}

export function reminderHoursFrom(settings: {
  deadlineReminderHours?: number;
}): number {
  const hours = settings.deadlineReminderHours;
  return typeof hours === "number" && Number.isFinite(hours) && hours > 0
    ? hours
    : DEFAULT_DEADLINE_REMINDER_HOURS;
}
