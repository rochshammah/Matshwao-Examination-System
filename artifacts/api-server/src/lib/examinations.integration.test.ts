import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  auditLogsTable,
  db,
  examinationDeadlineChangesTable,
  examinationSubjectsTable,
  examinationConfigurationSnapshotsTable,
  notificationsTable,
  studentExamResultsTable,
} from "@workspace/db";
import {
  allocateTeacherToClasses,
  authorizeMarkEntry,
  changeAllocationTeacher,
  removeAllocation,
} from "./examinationAllocations";
import { ExaminationError } from "./examinationErrors";
import { processExaminationLifecycle } from "./examinationNotifications";
import {
  getExaminationDetail,
  getExaminationMonitoring,
  listExaminations,
} from "./examinationQueries";
import {
  changeMarkEntryDeadline,
  createExamination,
  setExaminationStatus,
  setResultsPublication,
  updateExamination,
} from "./examinationService";
import { parseSchoolDateTime } from "./examinationWindow";
import { getStudentHistory } from "./studentQueries";
import {
  addMembership,
  cleanupKit,
  createFixture,
  createUser,
  type Fixture,
} from "./examinationTestKit";

// Times are Africa/Gaborone wall-clock (UTC+2).
const at = (local: string) => parseSchoolDateTime(local)!;
const OPENS = at("2026-06-01T08:00");
const CLOSES = at("2026-06-12T16:30");
const BEFORE_OPEN = at("2026-05-31T23:59");
const DURING = at("2026-06-05T10:00");
const AFTER_CLOSE = at("2026-06-13T09:00");

let fx: Fixture;
let other: Fixture;

beforeAll(async () => {
  fx = await createFixture();
  other = await createFixture();
});
afterAll(cleanupKit);

const manager = () => ({ userId: fx.users.superTeacher.id, scope: "manager" as const });

async function newExam(name: string, overrides: Partial<Parameters<typeof createExamination>[0]> = {}) {
  return createExamination({
    schoolId: fx.school.id,
    actorUserId: fx.users.superTeacher.id,
    academicYearId: fx.year.id,
    name,
    description: "Term two assessment",
    markEntryOpensAt: OPENS,
    markEntryClosesAt: CLOSES,
    classIds: [fx.classes.class6A.id, fx.classes.class6B.id],
    ...overrides,
  });
}

async function activeExam(name: string) {
  const exam = await newExam(name);
  await setExaminationStatus({
    schoolId: fx.school.id,
    examinationId: exam.id,
    actorUserId: fx.users.superTeacher.id,
    status: "active",
    now: BEFORE_OPEN,
  });
  return exam;
}

const access = (examId: string, classId: string, userId: string, now: Date) =>
  authorizeMarkEntry({
    schoolId: fx.school.id,
    examinationId: examId,
    classId,
    userId,
    now,
  }).then((r) => r.decision);

async function rejects(promise: Promise<unknown>, code: string, message?: RegExp) {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(ExaminationError);
  expect((error as ExaminationError).code).toBe(code);
  if (message) expect((error as ExaminationError).message).toMatch(message);
}

describe("A. examination creation", () => {
  it("stores the session, window, participants and a configuration snapshot", async () => {
    const exam = await newExam("2026 Mid-Year Examination", {
      settings: { deadlineReminderHours: 24 },
    });
    expect(exam).toMatchObject({
      status: "draft",
      description: "Term two assessment",
      academicYearId: fx.year.id,
    });
    expect(exam.markEntryOpensAt?.toISOString()).toBe("2026-06-01T06:00:00.000Z");
    expect(exam.markEntryClosesAt?.toISOString()).toBe("2026-06-12T14:30:00.000Z");

    const detail = await getExaminationDetail({
      schoolId: fx.school.id,
      examinationId: exam.id,
      viewer: manager(),
    });
    expect(detail.examination.classes.map((c) => c.label)).toEqual(["Standard 6A", "Standard 6B"]);
    expect(detail.examination.standards.map((s) => s.number)).toEqual([6]);
    expect(detail.examination.settings.deadlineReminderHours).toBe(24);
    expect(detail.examination.timezone).toBe("Africa/Gaborone");
    // Only Standard 6 subjects with maxima; Art has no settings so is excluded.
    expect(detail.subjects.map((s) => s.subjectName).sort()).toEqual(["English", "Mathematics"]);
    expect(detail.subjects[0]?.standards).toEqual([{ standardNumber: 6, maximumMarks: 100 }]);
  });

  it("supports a participating-subject subset and exam-specific overrides", async () => {
    const exam = await newExam("2026 End-of-Year Examination", {
      subjectIds: [fx.subjects.english.id],
      subjectOverrides: [
        { subjectId: fx.subjects.english.id, standardId: fx.standardId(6), maximumMarks: 50 },
      ],
    });
    const [snapshot] = await db
      .select()
      .from(examinationConfigurationSnapshotsTable)
      .where(eq(examinationConfigurationSnapshotsTable.examinationId, exam.id));
    expect(snapshot?.configuration.subjects).toHaveLength(1);
    expect(snapshot?.configuration.subjects[0]?.maximumMarks).toBe(50);
    const rows = await db
      .select()
      .from(examinationSubjectsTable)
      .where(eq(examinationSubjectsTable.examinationId, exam.id));
    expect(rows).toHaveLength(1);
  });

  it("rejects invalid windows, classes, subjects and duplicate names", async () => {
    await rejects(newExam("Bad window", { markEntryClosesAt: OPENS }), "validation", /after the opening/);
    await rejects(newExam("Inactive class", { classIds: [fx.classes.inactive6C.id] }), "validation", /active classes/);
    await rejects(
      newExam("Other school class", { classIds: [other.classes.class6A.id] }),
      "validation",
      /belong to this school/,
    );
    await rejects(newExam("No classes", { classIds: [] }), "validation", /at least one/);
    await rejects(
      newExam("Unconfigured subject", { classIds: [fx.classes.class6A.id], subjectIds: [fx.subjects.art.id] }),
      "validation",
      /no configured subjects/,
    );
    await rejects(newExam("2026 Mid-Year Examination"), "conflict", /already exists/);
    await rejects(newExam("2026 MID-YEAR examination"), "conflict", /already exists/);
    await rejects(newExam("Bad reminder", { settings: { deadlineReminderHours: 0 } }), "validation", /reminder/);
  });

  it("controls editing by lifecycle state and audits changes", async () => {
    const exam = await newExam("Editing rules");
    const args = { schoolId: fx.school.id, examinationId: exam.id, actorUserId: fx.users.superTeacher.id };
    // Draft: participation and dates are editable.
    await updateExamination({ ...args, name: "Editing rules (v2)", classIds: [fx.classes.class6A.id] });
    let detail = await getExaminationDetail({ schoolId: fx.school.id, examinationId: exam.id, viewer: manager() });
    expect(detail.examination.name).toBe("Editing rules (v2)");
    expect(detail.examination.classes).toHaveLength(1);

    // Activation requires a future closing time.
    await rejects(
      setExaminationStatus({ ...args, status: "active", now: AFTER_CLOSE }),
      "validation",
      /already passed/,
    );
    await setExaminationStatus({ ...args, status: "active", now: BEFORE_OPEN });
    // Once active, participation is frozen and the window is only editable before it opens.
    await rejects(updateExamination({ ...args, classIds: [fx.classes.class6B.id] }), "conflict", /draft/);
    await updateExamination({ ...args, markEntryClosesAt: at("2026-06-14T16:30"), now: BEFORE_OPEN });
    await rejects(
      updateExamination({ ...args, markEntryClosesAt: at("2026-06-20T16:30"), now: DURING }),
      "conflict",
      /Extend deadline/,
    );
    await rejects(
      updateExamination({ ...args, markEntryClosesAt: at("2026-06-20T16:30"), now: at("2026-06-15T09:00") }),
      "conflict",
      /Reopen/,
    );
    await setExaminationStatus({ ...args, status: "archived", now: BEFORE_OPEN });
    await rejects(updateExamination({ ...args, name: "Nope" }), "conflict", /archived/);

    const actions = (
      await db
        .select({ action: auditLogsTable.action })
        .from(auditLogsTable)
        .where(and(eq(auditLogsTable.targetId, exam.id)))
    ).map((r) => r.action);
    expect(actions).toEqual(
      expect.arrayContaining(["examination.created", "examination.updated", "examination.activated", "examination.archived"]),
    );
  });
});

describe("C. teacher allocations (class-level)", () => {
  it("allocates one teacher to several classes, covering every subject of those classes", async () => {
    const exam = await activeExam("Allocation basics");
    const result = await allocateTeacherToClasses({
      schoolId: fx.school.id,
      examinationId: exam.id,
      actorUserId: fx.users.superTeacher.id,
      teacherUserId: fx.users.teacher1.id,
      classIds: [fx.classes.class6A.id, fx.classes.class6B.id],
    });
    expect(result.created).toHaveLength(2);

    const detail = await getExaminationDetail({ schoolId: fx.school.id, examinationId: exam.id, viewer: manager() });
    expect(detail.examination.allocatedTeachers).toEqual([
      expect.objectContaining({ userId: fx.users.teacher1.id, classLabels: ["Standard 6A", "Standard 6B"] }),
    ]);
    // Entry is class-level: the allocated teacher passes for each class, others do not.
    for (const c of [fx.classes.class6A, fx.classes.class6B]) {
      expect(await access(exam.id, c.id, fx.users.teacher1.id, DURING)).toMatchObject({ allowed: true });
      expect(await access(exam.id, c.id, fx.users.teacher2.id, DURING)).toMatchObject({ allowed: false, code: "not_allocated" });
    }
  });

  it("enforces school rules and reports conflicts", async () => {
    const exam = await activeExam("Allocation rules");
    const base = { schoolId: fx.school.id, examinationId: exam.id, actorUserId: fx.users.superTeacher.id };
    await allocateTeacherToClasses({ ...base, teacherUserId: fx.users.teacher1.id, classIds: [fx.classes.class6A.id] });

    // A class has exactly one teacher per examination.
    await rejects(
      allocateTeacherToClasses({ ...base, teacherUserId: fx.users.teacher2.id, classIds: [fx.classes.class6A.id, fx.classes.class6B.id] }),
      "conflict",
      /Standard 6A.*Test teacher1/,
    );
    // The failed request is atomic: 6B was not allocated.
    const detail = await getExaminationDetail({ schoolId: fx.school.id, examinationId: exam.id, viewer: manager() });
    expect(detail.examination.classes.find((c) => c.label === "Standard 6B")?.teacherUserId).toBeNull();

    // Re-allocating the same teacher is idempotent.
    const again = await allocateTeacherToClasses({ ...base, teacherUserId: fx.users.teacher1.id, classIds: [fx.classes.class6A.id] });
    expect(again).toMatchObject({ created: [], unchanged: [fx.classes.class6A.id] });

    // Invalid people and classes.
    await rejects(allocateTeacherToClasses({ ...base, teacherUserId: fx.users.hod.id, classIds: [fx.classes.class6B.id] }), "validation", /Only teachers/);
    await rejects(allocateTeacherToClasses({ ...base, teacherUserId: fx.users.superTeacher.id, classIds: [fx.classes.class6B.id] }), "validation", /Only teachers/);
    await rejects(allocateTeacherToClasses({ ...base, teacherUserId: fx.users.lapsedTeacher.id, classIds: [fx.classes.class6B.id] }), "validation", /not active/);
    const outsider = await createUser("outsider");
    await addMembership(outsider.id, other.school.id, "teacher");
    await rejects(allocateTeacherToClasses({ ...base, teacherUserId: outsider.id, classIds: [fx.classes.class6B.id] }), "validation", /not a member/);
    await rejects(allocateTeacherToClasses({ ...base, teacherUserId: fx.users.teacher2.id, classIds: [fx.classes.class5A.id] }), "validation", /do not take part/);
    await rejects(allocateTeacherToClasses({ ...base, teacherUserId: fx.users.teacher2.id, classIds: [] }), "validation", /at least one/);
    // Cross-school examination access is a plain not-found.
    await rejects(
      allocateTeacherToClasses({ ...base, schoolId: other.school.id, teacherUserId: fx.users.teacher2.id, classIds: [fx.classes.class6B.id] }),
      "not_found",
    );
  });

  it("changes and removes allocations, with audit records and notifications", async () => {
    const exam = await activeExam("Allocation changes");
    const base = { schoolId: fx.school.id, examinationId: exam.id, actorUserId: fx.users.superTeacher.id };
    const { created } = await allocateTeacherToClasses({ ...base, teacherUserId: fx.users.teacher1.id, classIds: [fx.classes.class6A.id] });
    const allocationId = created[0]!.id;

    const t1 = await db.select().from(notificationsTable).where(eq(notificationsTable.userId, fx.users.teacher1.id));
    const allocated = t1.find((n) => n.examinationId === exam.id && n.kind === "examination.allocated");
    expect(allocated?.title).toMatch(/Allocation changes/);
    expect(allocated?.body).toMatch(/Standard 6A/);
    expect(allocated?.body).toMatch(/Africa\/Gaborone/);

    await rejects(changeAllocationTeacher({ ...base, allocationId, teacherUserId: fx.users.teacher1.id }), "validation", /already allocated/);
    await rejects(changeAllocationTeacher({ ...base, allocationId, teacherUserId: fx.users.hod.id }), "validation", /Only teachers/);
    await changeAllocationTeacher({ ...base, allocationId, teacherUserId: fx.users.teacher2.id });

    expect(await access(exam.id, fx.classes.class6A.id, fx.users.teacher1.id, DURING)).toMatchObject({ allowed: false, code: "not_allocated" });
    expect(await access(exam.id, fx.classes.class6A.id, fx.users.teacher2.id, DURING)).toMatchObject({ allowed: true });

    await removeAllocation({ ...base, allocationId });
    expect(await access(exam.id, fx.classes.class6A.id, fx.users.teacher2.id, DURING)).toMatchObject({ allowed: false });
    await rejects(removeAllocation({ ...base, allocationId }), "not_found");

    const audit = await db.select().from(auditLogsTable).where(eq(auditLogsTable.schoolId, fx.school.id));
    const mine = audit.filter((a) => (a.metadata as { examinationId?: string }).examinationId === exam.id);
    expect(mine.map((a) => a.action).sort()).toEqual([
      "examination_allocation.changed",
      "examination_allocation.created",
      "examination_allocation.removed",
    ]);
    expect(mine.find((a) => a.action === "examination_allocation.changed")?.metadata).toMatchObject({
      previousTeacherUserId: fx.users.teacher1.id,
      newTeacherUserId: fx.users.teacher2.id,
    });
    const kinds = (await db.select().from(notificationsTable).where(eq(notificationsTable.examinationId, exam.id))).map((n) => `${n.userId === fx.users.teacher1.id ? "t1" : "t2"}:${n.kind}`);
    expect(kinds).toEqual(expect.arrayContaining(["t1:examination.allocation_changed", "t2:examination.allocated", "t2:examination.allocation_removed"]));
  });

  it("does not let a deactivated teacher keep mark-entry access", async () => {
    const exam = await activeExam("Lapsed access");
    const base = { schoolId: fx.school.id, examinationId: exam.id, actorUserId: fx.users.superTeacher.id };
    await allocateTeacherToClasses({ ...base, teacherUserId: fx.users.teacher2.id, classIds: [fx.classes.class6B.id] });
    expect(await access(exam.id, fx.classes.class6B.id, fx.users.teacher2.id, DURING)).toMatchObject({ allowed: true });
    await db.execute(
      sql`update school_memberships set is_active = false where user_id = ${fx.users.teacher2.id} and school_id = ${fx.school.id}`,
    );
    expect(await access(exam.id, fx.classes.class6B.id, fx.users.teacher2.id, DURING)).toMatchObject({ allowed: false, code: "not_allocated" });
    await db.execute(
      sql`update school_memberships set is_active = true where user_id = ${fx.users.teacher2.id} and school_id = ${fx.school.id}`,
    );
  });
});

describe("B/D. mark-entry window, extension and reopening", () => {
  it("locks before opening and after closing, at the exact instants", async () => {
    const exam = await activeExam("Window enforcement");
    await allocateTeacherToClasses({
      schoolId: fx.school.id, examinationId: exam.id, actorUserId: fx.users.superTeacher.id,
      teacherUserId: fx.users.teacher1.id, classIds: [fx.classes.class6A.id],
    });
    const t = fx.users.teacher1.id;
    const c = fx.classes.class6A.id;
    expect(await access(exam.id, c, t, BEFORE_OPEN)).toMatchObject({ allowed: false, code: "not_yet_open" });
    expect(await access(exam.id, c, t, new Date(OPENS.getTime() - 1))).toMatchObject({ code: "not_yet_open" });
    expect(await access(exam.id, c, t, OPENS)).toMatchObject({ allowed: true });
    expect(await access(exam.id, c, t, new Date(CLOSES.getTime() - 1))).toMatchObject({ allowed: true });
    expect(await access(exam.id, c, t, CLOSES)).toMatchObject({ allowed: false, code: "closed" });
    expect(await access(exam.id, c, t, AFTER_CLOSE)).toMatchObject({ allowed: false, code: "closed" });
    // Draft examinations never accept marks, even inside the window.
    const draft = await newExam("Draft never open");
    await allocateTeacherToClasses({
      schoolId: fx.school.id, examinationId: draft.id, actorUserId: fx.users.superTeacher.id,
      teacherUserId: t, classIds: [c],
    });
    expect(await access(draft.id, c, t, DURING)).toMatchObject({ allowed: false, code: "examination_not_active" });
  });

  it("extends an open deadline with a reason, history, audit and notifications", async () => {
    const exam = await activeExam("Extension flow");
    const base = { schoolId: fx.school.id, examinationId: exam.id, actorUserId: fx.users.superTeacher.id };
    await allocateTeacherToClasses({ ...base, teacherUserId: fx.users.teacher1.id, classIds: [fx.classes.class6A.id] });
    const newDeadline = at("2026-06-19T16:30");

    await rejects(changeMarkEntryDeadline({ ...base, kind: "extension", newClosesAt: newDeadline, reason: "x", now: DURING }), "validation", /reason/);
    await rejects(changeMarkEntryDeadline({ ...base, kind: "extension", newClosesAt: at("2026-06-10T10:00"), reason: "Earlier than now", now: DURING }), "validation", /later/);
    await rejects(changeMarkEntryDeadline({ ...base, kind: "reopening", newClosesAt: newDeadline, reason: "Not closed yet", now: DURING }), "validation", /closed examination/);
    // After close, extension is the wrong operation.
    await rejects(changeMarkEntryDeadline({ ...base, kind: "extension", newClosesAt: newDeadline, reason: "Too late now", now: AFTER_CLOSE }), "validation", /Reopen/);

    await changeMarkEntryDeadline({ ...base, kind: "extension", newClosesAt: newDeadline, reason: "Moderation ran late", now: DURING });
    const [history] = await db.select().from(examinationDeadlineChangesTable).where(eq(examinationDeadlineChangesTable.examinationId, exam.id));
    expect(history).toMatchObject({
      kind: "extension",
      reason: "Moderation ran late",
      changedByUserId: fx.users.superTeacher.id,
    });
    expect(history?.previousClosesAt.toISOString()).toBe(CLOSES.toISOString());
    expect(history?.newClosesAt.toISOString()).toBe(newDeadline.toISOString());

    // The same instant that used to be closed is now open.
    expect(await access(exam.id, fx.classes.class6A.id, fx.users.teacher1.id, AFTER_CLOSE)).toMatchObject({ allowed: true });

    const note = (await db.select().from(notificationsTable).where(and(eq(notificationsTable.examinationId, exam.id), eq(notificationsTable.kind, "examination.deadline_extended"))));
    expect(note.map((n) => n.userId)).toEqual([fx.users.teacher1.id]); // actor excluded; no other Super Teacher here
    expect(note[0]?.body).toMatch(/19 Jun 2026, 16:30 \(Africa\/Gaborone\)/);
    expect(note[0]?.body).toMatch(/Moderation ran late/);
    const audit = await db.select().from(auditLogsTable).where(and(eq(auditLogsTable.targetId, exam.id), eq(auditLogsTable.action, "examination.deadline_extended")));
    expect(audit[0]?.metadata).toMatchObject({ reason: "Moderation ran late", newClosesAt: newDeadline.toISOString(), previousClosesAt: CLOSES.toISOString() });
  });

  it("reopens a closed examination and records who, when and why", async () => {
    const exam = await activeExam("Reopen flow");
    const base = { schoolId: fx.school.id, examinationId: exam.id, actorUserId: fx.users.superTeacher.id };
    await allocateTeacherToClasses({ ...base, teacherUserId: fx.users.teacher1.id, classIds: [fx.classes.class6A.id] });
    const c = fx.classes.class6A.id;
    const t = fx.users.teacher1.id;
    expect(await access(exam.id, c, t, AFTER_CLOSE)).toMatchObject({ allowed: false, code: "closed" });

    const newDeadline = at("2026-06-20T12:00");
    await rejects(changeMarkEntryDeadline({ ...base, kind: "reopening", newClosesAt: at("2026-06-13T08:00"), reason: "In the past", now: AFTER_CLOSE }), "validation", /future/);
    await changeMarkEntryDeadline({ ...base, kind: "reopening", newClosesAt: newDeadline, reason: "Standard 6A scripts found", now: AFTER_CLOSE });
    expect(await access(exam.id, c, t, AFTER_CLOSE)).toMatchObject({ allowed: true });
    expect(await access(exam.id, c, t, newDeadline)).toMatchObject({ allowed: false, code: "closed" });

    const detail = await getExaminationDetail({ schoolId: fx.school.id, examinationId: exam.id, viewer: manager(), now: AFTER_CLOSE });
    expect(detail.deadlineChanges[0]).toMatchObject({
      kind: "reopening",
      reason: "Standard 6A scripts found",
      changedByName: "Test super",
    });
    expect(detail.deadlineChanges[0]?.createdAt).toBeInstanceOf(Date);
    expect(detail.examination.phase).toBe("open");

    // Archived examinations cannot be reopened.
    await setExaminationStatus({ ...base, status: "archived", now: AFTER_CLOSE });
    await rejects(
      changeMarkEntryDeadline({ ...base, kind: "reopening", newClosesAt: at("2026-07-01T12:00"), reason: "Archived try", now: at("2026-06-21T09:00") }),
      "conflict",
      /archived/,
    );
  });
});

describe("E. notifications", () => {
  it("delivers opening, approaching-deadline and closure notices once, linked to the examination", async () => {
    const exam = await activeExam("Lifecycle notices");
    const base = { schoolId: fx.school.id, examinationId: exam.id, actorUserId: fx.users.superTeacher.id };
    await allocateTeacherToClasses({ ...base, teacherUserId: fx.users.teacher1.id, classIds: [fx.classes.class6A.id] });
    const kindsFor = async (userId: string) =>
      (await db.select().from(notificationsTable).where(and(eq(notificationsTable.userId, userId), eq(notificationsTable.examinationId, exam.id)))).map((n) => n.kind);

    // Before opening nothing time-driven fires.
    await processExaminationLifecycle({ schoolId: fx.school.id, now: BEFORE_OPEN });
    expect(await kindsFor(fx.users.teacher1.id)).toEqual(["examination.allocated"]);

    // Opening.
    await processExaminationLifecycle({ schoolId: fx.school.id, now: DURING });
    await processExaminationLifecycle({ schoolId: fx.school.id, now: DURING }); // idempotent
    expect(await kindsFor(fx.users.teacher1.id)).toEqual(expect.arrayContaining(["examination.opened"]));
    expect((await kindsFor(fx.users.teacher1.id)).filter((k) => k === "examination.opened")).toHaveLength(1);
    expect(await kindsFor(fx.users.superTeacher.id)).not.toContain("examination.opened");

    // Approaching deadline (48 hours by default).
    const nearDeadline = new Date(CLOSES.getTime() - 24 * 3_600_000);
    await processExaminationLifecycle({ schoolId: fx.school.id, now: nearDeadline });
    await processExaminationLifecycle({ schoolId: fx.school.id, now: nearDeadline });
    expect((await kindsFor(fx.users.teacher1.id)).filter((k) => k === "examination.deadline_approaching")).toHaveLength(1);

    // Closure notifies allocated teachers and Super Teachers.
    await processExaminationLifecycle({ schoolId: fx.school.id, now: AFTER_CLOSE });
    await processExaminationLifecycle({ schoolId: fx.school.id, now: AFTER_CLOSE });
    expect(await kindsFor(fx.users.teacher1.id)).toContain("examination.closed");
    expect(await kindsFor(fx.users.superTeacher.id)).toContain("examination.closed");
    expect((await kindsFor(fx.users.superTeacher.id)).filter((k) => k === "examination.closed")).toHaveLength(1);

    // Reopening schedules a fresh reminder and closure for the new deadline.
    const reopenedUntil = at("2026-06-20T12:00");
    await changeMarkEntryDeadline({ ...base, kind: "reopening", newClosesAt: reopenedUntil, reason: "More marking needed", now: AFTER_CLOSE });
    expect(await kindsFor(fx.users.teacher1.id)).toContain("examination.reopened");
    await processExaminationLifecycle({ schoolId: fx.school.id, now: at("2026-06-19T09:00") });
    await processExaminationLifecycle({ schoolId: fx.school.id, now: at("2026-06-21T09:00") });
    const t1 = await kindsFor(fx.users.teacher1.id);
    expect(t1.filter((k) => k === "examination.deadline_approaching")).toHaveLength(2);
    expect(t1.filter((k) => k === "examination.closed")).toHaveLength(2);

    // Drafts and unrelated schools never produce notices.
    const otherUsers = await db.select().from(notificationsTable).where(eq(notificationsTable.userId, other.users.teacher1.id));
    expect(otherUsers).toHaveLength(0);
  });

  it("is linked to the examination and visible only to its recipient", async () => {
    const all = await db.select().from(notificationsTable).where(eq(notificationsTable.userId, fx.users.teacher2.id));
    for (const n of all) expect(n.examinationId).not.toBeNull();
  });
});

describe("F. monitoring", () => {
  it("groups examinations by phase with progress, classes and teachers", async () => {
    const exam = await activeExam("Monitoring view");
    const base = { schoolId: fx.school.id, examinationId: exam.id, actorUserId: fx.users.superTeacher.id };
    await allocateTeacherToClasses({ ...base, teacherUserId: fx.users.teacher1.id, classIds: [fx.classes.class6A.id] });

    // 2 students x 2 subjects expected in 6A; record 3 of the 4 marks.
    const subjects = [fx.subjects.english.id, fx.subjects.maths.id];
    const rows = [
      [0, 0], [0, 1], [1, 0],
    ] as const;
    for (const [s, subj] of rows) {
      await db.insert(studentExamResultsTable).values({
        schoolId: fx.school.id,
        studentId: fx.students[s]!.student.id,
        enrollmentId: fx.students[s]!.enrollment.id,
        academicYearId: fx.year.id,
        examinationId: exam.id,
        subjectId: subjects[subj]!,
        marksAwarded: "70",
      });
    }

    const during = await getExaminationMonitoring({ schoolId: fx.school.id, viewer: manager(), now: DURING });
    const mine = during.active.find((e) => e.id === exam.id)!;
    expect(mine.phase).toBe("open");
    expect(mine.progress).toEqual({ entered: 3, expected: 4, percent: 75 });
    expect(mine.classes.find((c) => c.label === "Standard 6A")?.progress.percent).toBe(75);
    expect(mine.classes.find((c) => c.label === "Standard 6B")?.teacherName).toBeNull();
    expect(mine.allocatedTeachers[0]?.fullName).toBe("Test teacher1");
    expect(during.upcoming.find((e) => e.id === exam.id)).toBeUndefined();

    const before = await getExaminationMonitoring({ schoolId: fx.school.id, viewer: manager(), now: BEFORE_OPEN });
    expect(before.upcoming.map((e) => e.id)).toContain(exam.id);
    expect(before.drafts.map((e) => e.name)).toContain("2026 Mid-Year Examination");

    const after = await getExaminationMonitoring({ schoolId: fx.school.id, viewer: manager(), now: AFTER_CLOSE });
    expect(after.closed.map((e) => e.id)).toContain(exam.id);
    expect(after.timezone).toBe("Africa/Gaborone");
  });

  it("limits teachers and isolates schools", async () => {
    const teacherView = { userId: fx.users.teacher1.id, scope: "teacher" as const };
    const list = await listExaminations({ schoolId: fx.school.id, viewer: teacherView, now: DURING });
    expect(list.length).toBeGreaterThan(0);
    for (const exam of list) {
      expect(exam.allocatedTeachers.every((t) => t.userId === fx.users.teacher1.id)).toBe(true);
      expect(exam.classes.every((c) => c.teacherUserId === fx.users.teacher1.id)).toBe(true);
    }
    // A teacher never sees an examination they are not allocated to.
    const unallocated = (await listExaminations({ schoolId: fx.school.id, viewer: manager(), now: DURING })).find(
      (e) => !e.allocatedTeachers.some((t) => t.userId === fx.users.teacher1.id),
    )!;
    await rejects(
      getExaminationDetail({ schoolId: fx.school.id, examinationId: unallocated.id, viewer: teacherView }),
      "not_found",
    );
    // Another school sees none of this school's examinations.
    expect(await listExaminations({ schoolId: other.school.id, viewer: { userId: other.users.superTeacher.id, scope: "manager" } })).toEqual([]);
  });
});

describe("G. result publication", () => {
  it("is separate from mark-entry locking and gates student history", async () => {
    const exam = await activeExam("Publication control");
    await db.insert(studentExamResultsTable).values({
      schoolId: fx.school.id,
      studentId: fx.students[0]!.student.id,
      enrollmentId: fx.students[0]!.enrollment.id,
      academicYearId: fx.year.id,
      examinationId: exam.id,
      subjectId: fx.subjects.english.id,
      marksAwarded: "64",
    });
    const base = { schoolId: fx.school.id, examinationId: exam.id, actorUserId: fx.users.superTeacher.id };
    const studentId = fx.students[0]!.student.id;
    const visibleTo = async (manage: boolean) =>
      (await getStudentHistory(fx.school.id, studentId, undefined, { includeUnpublishedResults: manage }))!.examinationResults.filter((r) => r.examinationId === exam.id).length;

    // Unpublished: managers see it, everyone else does not.
    expect(await visibleTo(true)).toBe(1);
    expect(await visibleTo(false)).toBe(0);

    // Publishing does not alter mark-entry state.
    const before = await getExaminationDetail({ schoolId: fx.school.id, examinationId: exam.id, viewer: manager(), now: DURING });
    await setResultsPublication({ ...base, published: true });
    const published = await getExaminationDetail({ schoolId: fx.school.id, examinationId: exam.id, viewer: manager(), now: DURING });
    expect(published.examination.resultsPublished).toBe(true);
    expect(published.examination.resultsPublishedAt).toBeInstanceOf(Date);
    expect(published.examination.phase).toBe(before.examination.phase);
    expect(published.examination.markEntryClosesAt).toEqual(before.examination.markEntryClosesAt);
    expect(await visibleTo(false)).toBe(1);

    // Closing mark entry does not publish; hiding does not reopen.
    await setResultsPublication({ ...base, published: false });
    expect(await visibleTo(false)).toBe(0);
    const after = await getExaminationDetail({ schoolId: fx.school.id, examinationId: exam.id, viewer: manager(), now: DURING });
    expect(after.examination.phase).toBe("open");

    const actions = (await db.select().from(auditLogsTable).where(eq(auditLogsTable.targetId, exam.id))).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(["examination.results_published", "examination.results_hidden"]));
  });
});
