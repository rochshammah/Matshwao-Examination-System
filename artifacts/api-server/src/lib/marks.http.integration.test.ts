import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { and, eq, like } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  auditLogsTable,
  db,
  examinationMarkAuditsTable,
  installAuditProtection,
  pool,
  studentExamResultsTable,
  usersTable,
} from "@workspace/db";
import { cleanupKit, createFixture, createUser, type Fixture } from "./examinationTestKit";

process.env.LOG_LEVEL = "silent";

// Only Clerk's identity lookup is replaced; middleware, authorization, validation and the database are real.
vi.mock("@clerk/express", () => ({
  clerkMiddleware: () => (_req: unknown, _res: unknown, next: () => void) => next(),
  getAuth: (req: { headers: Record<string, string | undefined> }) => ({
    userId: req.headers["x-test-clerk-id"] ?? null,
  }),
  clerkClient: { users: { getUser: vi.fn() } },
}));

let server: Server;
let base: string;
let fx: Fixture;
let other: Fixture;
type TestUser = { clerkUserId: string } | null;

beforeAll(async () => {
  await installAuditProtection(pool);
  const { default: app } = await import("../app");
  server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  fx = await createFixture();
  other = await createFixture();
});
afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
  await cleanupKit();
  await pool.end();
});

async function call(method: string, path: string, user: TestUser, body?: unknown, options: { origin?: string | null } = {}) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (user) headers["x-test-clerk-id"] = user.clerkUserId;
  const origin = options.origin === undefined ? base : options.origin;
  if (origin) headers.origin = origin;
  const response = await fetch(`${base}/api${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await response.text();
  let json: any = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = text; }
  return { status: response.status, body: json };
}

const hours = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();
const S = () => `/schools/${fx.school.id}`;
let n = 0;

/** An active examination whose mark-entry window is open now; 6A -> teacher1, 6B -> teacher2. */
async function openExamViaApi() {
  const created = await call("POST", `${S()}/examinations`, fx.users.superTeacher, {
    academicYearId: fx.year.id, name: `HTTP marks ${++n}`,
    markEntryOpensAt: hours(-24), markEntryClosesAt: hours(24),
    classIds: [fx.classes.class6A.id, fx.classes.class6B.id],
  });
  expect(created.status).toBe(201);
  const id = created.body.examination.id as string;
  expect((await call("PUT", `${S()}/examinations/${id}/status`, fx.users.superTeacher, { status: "active" })).status).toBe(200);
  for (const [teacher, cls] of [[fx.users.teacher1, fx.classes.class6A], [fx.users.teacher2, fx.classes.class6B]] as const) {
    expect((await call("POST", `${S()}/examinations/${id}/allocations`, fx.users.superTeacher, { teacherUserId: teacher.id, classIds: [cls.id] })).status).toBe(201);
  }
  return id;
}

const sheetPath = (exam: string, cls = fx.classes.class6A.id) => `${S()}/examinations/${exam}/classes/${cls}/marks-sheet`;
const savePath = (exam: string, subject = fx.subjects.english.id, cls = fx.classes.class6A.id) =>
  `${S()}/examinations/${exam}/classes/${cls}/subjects/${subject}/marks`;
const entry = (i: number, marks: number | null, expectedVersion: number | null = null) => ({
  enrollmentId: fx.students[i]!.enrollment.id, marks, expectedVersion,
});

describe("authentication and request integrity", () => {
  it("rejects unauthenticated, cross-origin and inactive-account requests", async () => {
    const id = await openExamViaApi();
    const routes: Array<[string, string, unknown?]> = [
      ["GET", `${S()}/teacher-dashboard`],
      ["GET", sheetPath(id)],
      ["PUT", savePath(id), { entries: [entry(0, 5)] }],
      ["GET", `${S()}/examinations/${id}/classes/${fx.classes.class6A.id}/mark-audit`],
    ];
    for (const [method, path, body] of routes) {
      expect((await call(method, path, null, body)).status, `${method} ${path}`).toBe(401);
    }
    const crossOrigin = await call("PUT", savePath(id), fx.users.teacher1, { entries: [entry(0, 5)] }, { origin: "https://evil.example" });
    expect(crossOrigin.status).toBe(403);
    const pending = await createUser("pending-marks", { status: "pending" });
    expect((await call("GET", sheetPath(id), pending)).status).toBe(403);
    expect((await call("GET", `${S()}/teacher-dashboard`, pending)).status).toBe(403);
    // Nothing was written by any of the above.
    expect(await db.select().from(studentExamResultsTable).where(eq(studentExamResultsTable.examinationId, id))).toHaveLength(0);
  });

  it("rejects malformed requests with 400", async () => {
    const id = await openExamViaApi();
    for (const body of [
      {}, { entries: [] }, { entries: [{ enrollmentId: "x", marks: 5, expectedVersion: null }] },
      { entries: [{ enrollmentId: fx.students[0]!.enrollment.id, marks: "50", expectedVersion: null }] },
      { entries: [{ enrollmentId: fx.students[0]!.enrollment.id, marks: 5 }] },
    ]) {
      expect((await call("PUT", savePath(id), fx.users.teacher1, body)).status).toBe(400);
    }
    expect((await call("PUT", `${S()}/examinations/${id}/classes/nope/subjects/x/marks`, fx.users.teacher1, { entries: [entry(0, 1)] })).status).toBe(400);
  });
});

describe("teacher workflow over HTTP", () => {
  it("dashboard -> sheet -> save -> move to another subject, seeing only allocated classes", async () => {
    const id = await openExamViaApi();

    const dash = await call("GET", `${S()}/teacher-dashboard`, fx.users.teacher1);
    expect(dash.status).toBe(200);
    const mine = dash.body.examinations.find((e: any) => e.examinationId === id);
    expect(mine).toMatchObject({ phase: "open", canEnterMarks: true, timezone: "Africa/Gaborone" });
    expect(mine.classes.map((c: any) => c.label)).toEqual(["Standard 6A"]);
    expect(mine.classes[0].subjects.map((s: any) => s.subjectName)).toEqual(["English", "Mathematics"]);
    expect(mine.markEntryOpensAt).toBeTruthy();
    expect(dash.body.notifications.some((x: any) => x.examinationId === id && x.kind === "examination.allocated")).toBe(true);
    expect(JSON.stringify(dash.body)).not.toContain("Standard 6B");

    const sheet = await call("GET", sheetPath(id), fx.users.teacher1);
    expect(sheet.status).toBe(200);
    expect(sheet.body.access).toMatchObject({ canEdit: true, code: null });
    expect(sheet.body.students.map((s: any) => s.fullName)).toEqual(["Student One", "Student Two"]);
    expect(sheet.body.students[0]).toMatchObject({ studentNumber: expect.any(String), gender: expect.any(String) });
    expect(sheet.body.subjects.map((s: any) => [s.subjectName, s.maximumMarks])).toEqual([["English", 100], ["Mathematics", 100]]);
    expect(sheet.body.entries).toEqual([]);

    // English: one valid mark, one zero, in one request.
    const eng = await call("PUT", savePath(id), fx.users.teacher1, { entries: [entry(0, 64.5), entry(1, 0)] });
    expect(eng.status).toBe(200);
    expect(eng.body.outcomes.map((o: any) => [o.status, o.marks, o.version])).toEqual([["saved", 64.5, 1], ["saved", 0, 1]]);
    // Mathematics: a rejected and an accepted mark; the rejection does not block the other.
    const maths = await call("PUT", savePath(id, fx.subjects.maths.id), fx.users.teacher1, { entries: [entry(0, 140), entry(1, 88)] });
    expect(maths.body.outcomes[0]).toMatchObject({ status: "rejected", code: "exceeds_maximum", marks: null });
    expect(maths.body.outcomes[0].message).toMatch(/maximum of 100/);
    expect(maths.body.outcomes[1]).toMatchObject({ status: "saved", marks: 88 });

    // Reload: zero is present and distinct; the rejected mark is simply absent (blank).
    const again = await call("GET", sheetPath(id), fx.users.teacher1);
    const byKey = new Map(again.body.entries.map((e: any) => [`${e.enrollmentId}:${e.subjectId}`, e]));
    const key = (i: number, subject: string) => `${fx.students[i]!.enrollment.id}:${subject}`;
    expect((byKey.get(key(1, fx.subjects.english.id)) as any).marks).toBe(0);
    expect(byKey.has(key(0, fx.subjects.maths.id))).toBe(false);
    expect(again.body.subjects.find((s: any) => s.subjectName === "English")).toMatchObject({ entered: 2, expected: 2 });
    expect(again.body.subjects.find((s: any) => s.subjectName === "Mathematics")).toMatchObject({ entered: 1, expected: 2 });

    const dash2 = await call("GET", `${S()}/teacher-dashboard`, fx.users.teacher1);
    const cls = dash2.body.examinations.find((e: any) => e.examinationId === id).classes[0];
    expect(cls).toMatchObject({ outstandingMarks: 1, completedSubjects: 1 });
    expect(cls.progress).toMatchObject({ entered: 3, expected: 4, percent: 75 });
  });

  it("autosave: a rapid sequence of edits keeps the right final value, versions and audit rows", async () => {
    const id = await openExamViaApi();
    let version: number | null = null;
    const typed = [5, 50, 55, 0, null, 7];
    for (const marks of typed) {
      const res = await call("PUT", savePath(id), fx.users.teacher1, { entries: [entry(0, marks, version)] });
      expect(res.status).toBe(200);
      const outcome = res.body.outcomes[0];
      expect(outcome.status).toBe("saved");
      expect(outcome.marks).toBe(marks);
      version = outcome.version;
    }
    expect(version).toBe(6);
    const sheet = await call("GET", sheetPath(id), fx.users.teacher1);
    expect(sheet.body.entries[0]).toMatchObject({ marks: 7, version: 6 });
    const audit = await call("GET", `${S()}/examinations/${id}/classes/${fx.classes.class6A.id}/mark-audit`, fx.users.superTeacher);
    expect(audit.body.entries.map((e: any) => e.action).reverse()).toEqual(["created", "updated", "updated", "updated", "cleared", "updated"]);
    // An autosave retry after a lost response is harmless: same value + same base version is a no-op.
    const retry = await call("PUT", savePath(id), fx.users.teacher1, { entries: [entry(0, 7, 5)] });
    expect(retry.body.outcomes[0]).toMatchObject({ status: "unchanged", version: 6 });
  });

  it("reports an edit conflict instead of overwriting, then accepts the edit after reloading", async () => {
    const id = await openExamViaApi();
    await call("PUT", savePath(id), fx.users.teacher1, { entries: [entry(0, 40)] }); // v1
    await call("PUT", savePath(id), fx.users.teacher1, { entries: [entry(0, 45, 1)] }); // v2 from "tab B"
    const stale = await call("PUT", savePath(id), fx.users.teacher1, { entries: [entry(0, 90, 1)] }); // tab A, stale
    expect(stale.status).toBe(200);
    expect(stale.body.outcomes[0]).toMatchObject({ status: "conflict", marks: 45, version: 2, updatedByName: "Test teacher1", code: "conflict" });
    const sheet = await call("GET", sheetPath(id), fx.users.teacher1);
    expect(sheet.body.entries[0]).toMatchObject({ marks: 45, version: 2 });
    const reloaded = await call("PUT", savePath(id), fx.users.teacher1, { entries: [entry(0, 90, 2)] });
    expect(reloaded.body.outcomes[0]).toMatchObject({ status: "saved", marks: 90, version: 3 });
  });
});

describe("permissions", () => {
  it("restricts every marks endpoint to the allocated teacher (and read-only managers)", async () => {
    const id = await openExamViaApi();
    await call("PUT", savePath(id), fx.users.teacher1, { entries: [entry(0, 50)] });
    const before = await db.select().from(studentExamResultsTable).where(eq(studentExamResultsTable.examinationId, id));

    // Teacher 2 is allocated to 6B only.
    const peek = await call("GET", sheetPath(id), fx.users.teacher2);
    expect(peek.status).toBe(403);
    expect(JSON.stringify(peek.body)).not.toContain("Student One");
    const write = await call("PUT", savePath(id), fx.users.teacher2, { entries: [entry(0, 99, 1)] });
    expect(write.status).toBe(403);
    expect(write.body).toMatchObject({ code: "not_allocated", phase: "open" });
    // Teacher 1 cannot use 6B, and cannot smuggle a 6A student through 6B.
    expect((await call("GET", sheetPath(id, fx.classes.class6B.id), fx.users.teacher1)).status).toBe(403);
    expect((await call("PUT", savePath(id, fx.subjects.english.id, fx.classes.class6B.id), fx.users.teacher1, { entries: [entry(0, 99)] })).body.code).toBe("not_allocated");
    const smuggle = await call("PUT", savePath(id, fx.subjects.english.id, fx.classes.class6B.id), fx.users.teacher2, { entries: [entry(0, 99)] });
    expect(smuggle.body.outcomes[0]).toMatchObject({ status: "rejected", code: "not_in_class" });
    // A class outside the examination.
    expect((await call("PUT", savePath(id, fx.subjects.english.id, fx.classes.class5A.id), fx.users.teacher1, { entries: [entry(0, 1)] })).body.code).toBe("class_not_in_examination");

    // HOD and Super Teacher may look, never write.
    for (const viewer of [fx.users.hod, fx.users.superTeacher]) {
      const view = await call("GET", sheetPath(id), viewer);
      expect(view.status).toBe(200);
      expect(view.body.access.canEdit).toBe(false);
      expect((await call("PUT", savePath(id), viewer, { entries: [entry(0, 99, 1)] })).status).toBe(403);
    }
    // Teachers and HODs cannot read the audit trail; other schools cannot reach anything.
    const auditPath = `${S()}/examinations/${id}/classes/${fx.classes.class6A.id}/mark-audit`;
    for (const user of [fx.users.teacher1, fx.users.teacher2, fx.users.hod, other.users.superTeacher, other.users.teacher1]) {
      expect((await call("GET", auditPath, user)).status).toBe(403);
    }
    for (const user of [other.users.superTeacher, other.users.teacher1]) {
      expect((await call("GET", sheetPath(id), user)).status).toBe(403);
      expect((await call("PUT", savePath(id), user, { entries: [entry(0, 1, 1)] })).status).toBe(403);
    }
    // A Super Teacher of another school naming their own school gets a plain 404 for this examination.
    expect((await call("GET", `/schools/${other.school.id}/examinations/${id}/classes/${fx.classes.class6A.id}/marks-sheet`, other.users.superTeacher)).status).toBe(404);

    const after = await db.select().from(studentExamResultsTable).where(eq(studentExamResultsTable.examinationId, id));
    expect(after).toEqual(before);
  });

  it("is locked by the server clock before opening and after closing, and unlocked by reopening", async () => {
    const early = await call("POST", `${S()}/examinations`, fx.users.superTeacher, {
      academicYearId: fx.year.id, name: `HTTP early ${++n}`, markEntryOpensAt: hours(24), markEntryClosesAt: hours(48),
      classIds: [fx.classes.class6A.id],
    });
    const earlyId = early.body.examination.id as string;
    await call("PUT", `${S()}/examinations/${earlyId}/status`, fx.users.superTeacher, { status: "active" });
    await call("POST", `${S()}/examinations/${earlyId}/allocations`, fx.users.superTeacher, { teacherUserId: fx.users.teacher1.id, classIds: [fx.classes.class6A.id] });
    const notYet = await call("PUT", savePath(earlyId), fx.users.teacher1, { entries: [entry(0, 10)] });
    expect(notYet.status).toBe(403);
    expect(notYet.body).toMatchObject({ code: "not_yet_open", phase: "upcoming" });
    const sheetEarly = await call("GET", sheetPath(earlyId), fx.users.teacher1);
    expect(sheetEarly.body.access).toMatchObject({ canEdit: false, code: "not_yet_open" });

    const id = await openExamViaApi();
    await call("PUT", savePath(id), fx.users.teacher1, { entries: [entry(0, 10)] });
    // Time passes: nothing but the clock changes.
    await pool.query("update examinations set mark_entry_closes_at = now() - interval '1 minute' where id = $1", [id]);
    const late = await call("PUT", savePath(id), fx.users.teacher1, { entries: [entry(0, 20, 1)] });
    expect(late.status).toBe(403);
    expect(late.body).toMatchObject({ code: "closed", phase: "closed" });
    const sheetLate = await call("GET", sheetPath(id), fx.users.teacher1);
    expect(sheetLate.body.access).toMatchObject({ canEdit: false, code: "closed" });
    expect(sheetLate.body.entries[0].marks).toBe(10);

    // A teacher cannot reopen; a Super Teacher can, and entry resumes immediately.
    expect((await call("POST", `${S()}/examinations/${id}/reopenings`, fx.users.teacher1, { closesAt: hours(5), reason: "Please let me in" })).status).toBe(403);
    expect((await call("PUT", savePath(id), fx.users.teacher1, { entries: [entry(0, 20, 1)] })).status).toBe(403);
    expect((await call("POST", `${S()}/examinations/${id}/reopenings`, fx.users.superTeacher, { closesAt: hours(5), reason: "Late scripts found" })).status).toBe(200);
    const resumed = await call("PUT", savePath(id), fx.users.teacher1, { entries: [entry(0, 20, 1)] });
    expect(resumed.body.outcomes[0]).toMatchObject({ status: "saved", marks: 20, version: 2 });
  });
});

describe("audit trail", () => {
  it("records who changed what, exposes it read-only to Super Teachers, and cannot be edited through the API", async () => {
    const id = await openExamViaApi();
    await call("PUT", savePath(id), fx.users.teacher1, { entries: [entry(0, 30), entry(1, 0)] });
    await call("PUT", savePath(id), fx.users.teacher1, { entries: [entry(0, 35, 1)] });
    const path = `${S()}/examinations/${id}/classes/${fx.classes.class6A.id}/mark-audit`;
    const trail = await call("GET", path, fx.users.superTeacher);
    expect(trail.status).toBe(200);
    expect(trail.body.entries).toHaveLength(3);
    const edit = trail.body.entries.find((e: any) => e.action === "updated");
    expect(edit).toMatchObject({
      studentName: "Student One", subjectName: "English", previousMarks: 30, newMarks: 35, maximumMarks: 100,
      changedByUserId: fx.users.teacher1.id, changedByName: "Test teacher1",
    });
    expect(new Date(edit.createdAt).getTime()).toBeLessThanOrEqual(Date.now());
    const zero = trail.body.entries.find((e: any) => e.studentName === "Student Two");
    expect(zero).toMatchObject({ action: "created", previousMarks: null, newMarks: 0 });

    // There is no API route to change or remove audit records.
    for (const method of ["PUT", "PATCH", "POST", "DELETE"]) {
      expect([404, 405], method).toContain((await call(method, path, fx.users.superTeacher, {})).status);
    }
    // Even a Super Teacher's database-level attempt is refused (triggers).
    await expect(pool.query("delete from examination_mark_audits where examination_id = $1", [id])).rejects.toThrow(/append-only/);
    expect(await db.select().from(examinationMarkAuditsTable).where(eq(examinationMarkAuditsTable.examinationId, id))).toHaveLength(3);
  });

  it("also records allocation changes, deadline changes, reopening, transfers, configuration and user management", async () => {
    const id = await openExamViaApi();
    const sa = fx.users.superTeacher;
    const logged = async (action: string, extra?: (row: typeof auditLogsTable.$inferSelect) => boolean) =>
      (await db.select().from(auditLogsTable).where(and(eq(auditLogsTable.schoolId, fx.school.id), eq(auditLogsTable.action, action)))).filter(extra ?? (() => true));

    // Allocation change + removal.
    const classes = (await call("GET", `${S()}/examinations/${id}/allocations`, sa)).body;
    const a6A = classes.find((c: any) => c.label === "Standard 6A").allocationId;
    expect((await call("PATCH", `${S()}/examinations/${id}/allocations/${a6A}`, sa, { teacherUserId: fx.users.teacher2.id })).status).toBe(200);
    expect((await call("DELETE", `${S()}/examinations/${id}/allocations/${a6A}`, sa)).status).toBe(200);
    expect(await logged("examination_allocation.changed", (r) => (r.targetName ?? "").includes(String(n)))).not.toHaveLength(0);
    expect(await logged("examination_allocation.removed")).not.toHaveLength(0);

    // Deadline extension, then closing and reopening.
    expect((await call("POST", `${S()}/examinations/${id}/deadline-extensions`, sa, { closesAt: hours(72), reason: "Moderation delayed" })).status).toBe(200);
    await pool.query("update examinations set mark_entry_closes_at = now() - interval '1 hour' where id = $1", [id]);
    expect((await call("POST", `${S()}/examinations/${id}/reopenings`, sa, { closesAt: hours(10), reason: "Scripts found late" })).status).toBe(200);
    const extended = await logged("examination.deadline_extended", (r) => r.targetId === id);
    const reopened = await logged("examination.reopened", (r) => r.targetId === id);
    expect(extended[0]?.metadata).toMatchObject({ reason: "Moderation delayed" });
    expect(reopened[0]?.metadata).toMatchObject({ reason: "Scripts found late" });
    expect(reopened[0]?.actorUserId).toBe(sa.id);

    // Academic configuration: subject creation, grading scale, class status.
    const subject = await call("POST", `/academic/schools/${fx.school.id}/subjects`, sa, {
      name: "Science", code: "SCI", isActive: true, isCapa: false, includeInOverall: true,
      standardSettings: [{ standardId: fx.standardId(6), maximumMarks: 100 }],
    });
    expect(subject.status).toBe(201);
    expect((await logged("academic.subject.created")).length).toBeGreaterThan(0);
    const config = await call("GET", `/academic/schools/${fx.school.id}/configuration`, sa);
    expect(config.status).toBe(200);
    const grading = await call("PUT", `/academic/schools/${fx.school.id}/grade-boundaries`, sa, { boundaries: config.body.gradeBoundaries.map((b: any) => ({ grade: b.grade, minimumPercent: b.minimumPercent })) });
    expect(grading.status).toBe(200);
    expect((await logged("academic.grading.updated")).length).toBeGreaterThan(0);
    expect((await call("PATCH", `/academic/schools/${fx.school.id}/classes/${fx.classes.inactive6C.id}`, sa, { isActive: true })).status).toBe(200);
    expect((await db.select().from(auditLogsTable).where(and(eq(auditLogsTable.schoolId, fx.school.id), like(auditLogsTable.action, "academic.class%")))).length).toBeGreaterThan(0);

    // Student transfer (6A -> 6B, same standard).
    const transfer = await call("POST", `${S()}/students/${fx.students[1]!.student.id}/transfers`, sa, {
      academicYearId: fx.year.id, classId: fx.classes.class6B.id, effectiveOn: "2026-03-02", reason: "Class balance",
    });
    expect(transfer.status).toBe(200);
    expect(await logged("student.class_transferred")).not.toHaveLength(0);

    // User management: membership and account status.
    // Super Teachers may change teacher access only (existing rule), and it is audited.
    expect((await call("PATCH", `${S()}/members/${fx.users.hod.id}/status`, sa, { isActive: false })).status).toBe(403);
    expect((await call("PATCH", `${S()}/members/${fx.users.teacher2.id}/status`, sa, { isActive: false })).status).toBe(200);
    const memberAudit = await db.select().from(auditLogsTable).where(and(eq(auditLogsTable.schoolId, fx.school.id), eq(auditLogsTable.action, "school_member.deactivated"), eq(auditLogsTable.targetName, fx.users.teacher2.email)));
    expect(memberAudit.length).toBeGreaterThan(0);
    expect(memberAudit[0]?.actorUserId).toBe(sa.id);
    const admin = await createUser("admin-marks");
    await db.update(usersTable).set({ platformRole: "platform_admin" }).where(eq(usersTable.id, admin.id));
    expect((await call("PATCH", `/users/${fx.users.lapsedTeacher.id}/status`, admin, { status: "suspended" })).status).toBe(200);
    const userAudit = await db.select().from(auditLogsTable).where(and(eq(auditLogsTable.action, "user.suspended"), eq(auditLogsTable.targetId, fx.users.lapsedTeacher.id)));
    expect(userAudit).toHaveLength(1);
    expect(userAudit[0]?.actorUserId).toBe(admin.id);
  });
});
