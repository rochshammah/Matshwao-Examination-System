import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  db,
  examinationTeacherAllocationsTable,
  examinationsTable,
  notificationsTable,
  pool,
  studentExamResultsTable,
} from "@workspace/db";
import { formatSchoolDateTime, parseSchoolDateTime } from "./examinationWindow";
import {
  addMembership,
  cleanupKit,
  createFixture,
  createUser,
  type Fixture,
} from "./examinationTestKit";

process.env.LOG_LEVEL = "silent";

// Only Clerk is replaced: the signed-in identity comes from a test header. The
// application's own middleware, authorization, validation and database run for real.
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

async function call(
  method: string,
  path: string,
  user: TestUser,
  body?: unknown,
  options: { origin?: string | null } = {},
) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (user) headers["x-test-clerk-id"] = user.clerkUserId;
  const origin = options.origin === undefined ? base : options.origin;
  if (origin) headers.origin = origin;
  const response = await fetch(`${base}/api${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return { status: response.status, body: json };
}

const hoursFromNow = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();
const S = () => `/schools/${fx.school.id}`;

async function createExamViaApi(name: string, opens = -24, closes = 24) {
  const res = await call("POST", `${S()}/examinations`, fx.users.superTeacher, {
    academicYearId: fx.year.id,
    name,
    description: "Created through the API",
    markEntryOpensAt: hoursFromNow(opens),
    markEntryClosesAt: hoursFromNow(closes),
    classIds: [fx.classes.class6A.id, fx.classes.class6B.id],
  });
  expect(res.status).toBe(201);
  return res.body.examination.id as string;
}

async function activate(examId: string) {
  const res = await call("PUT", `${S()}/examinations/${examId}/status`, fx.users.superTeacher, { status: "active" });
  expect(res.status).toBe(200);
}

describe("authentication and request integrity", () => {
  it("rejects every examination endpoint without a session (401)", async () => {
    const id = "00000000-0000-4000-8000-000000000001";
    const requests: Array<[string, string, unknown?]> = [
      ["GET", `${S()}/examinations`],
      ["POST", `${S()}/examinations`, {}],
      ["GET", `${S()}/examination-monitoring`],
      ["GET", `${S()}/examinations/${id}`],
      ["PATCH", `${S()}/examinations/${id}`, {}],
      ["PUT", `${S()}/examinations/${id}/status`, { status: "active" }],
      ["POST", `${S()}/examinations/${id}/deadline-extensions`, {}],
      ["POST", `${S()}/examinations/${id}/reopenings`, {}],
      ["PUT", `${S()}/examinations/${id}/results-visibility`, { published: true }],
      ["GET", `${S()}/examinations/${id}/allocations`],
      ["POST", `${S()}/examinations/${id}/allocations`, {}],
      ["PATCH", `${S()}/examinations/${id}/allocations/${id}`, {}],
      ["DELETE", `${S()}/examinations/${id}/allocations/${id}`],
      ["GET", `${S()}/examinations/${id}/classes/${id}/mark-entry-access`],
    ];
    for (const [method, path, body] of requests) {
      const res = await call(method, path, null, body);
      expect(res.status, `${method} ${path}`).toBe(401);
    }
  });

  it("rejects cross-origin requests (403) before any work happens", async () => {
    const res = await call("POST", `${S()}/examinations`, fx.users.superTeacher, {}, { origin: "https://evil.example" });
    expect(res.status).toBe(403);
    expect(res.body.error).toMatch(/Cross-origin/);
  });

  it("rejects accounts that are not active (pending)", async () => {
    const pending = await createUser("pending", { status: "pending" });
    await addMembership(pending.id, fx.school.id, "super_teacher");
    const res = await call("GET", `${S()}/examinations`, pending);
    expect(res.status).toBe(403);
  });

  it("rejects malformed identifiers and bodies (400)", async () => {
    expect((await call("GET", `/schools/not-a-uuid/examinations`, fx.users.superTeacher)).status).toBe(400);
    expect((await call("POST", `${S()}/examinations`, fx.users.superTeacher, { name: "x" })).status).toBe(400);
    expect(
      (
        await call("POST", `${S()}/examinations`, fx.users.superTeacher, {
          academicYearId: fx.year.id,
          name: "Bad dates",
          markEntryOpensAt: "next tuesday",
          markEntryClosesAt: hoursFromNow(5),
          classIds: [fx.classes.class6A.id],
        })
      ).body.error,
    ).toMatch(/valid date/);
  });
});

describe("school isolation", () => {
  it("denies people with no membership, and Super Teachers of other schools (403)", async () => {
    const outsider = await createUser("outsider");
    const examId = await createExamViaApi("Isolation exam");
    for (const user of [outsider, other.users.superTeacher, other.users.teacher1]) {
      expect((await call("GET", `${S()}/examinations`, user)).status).toBe(403);
      expect((await call("GET", `${S()}/examination-monitoring`, user)).status).toBe(403);
      expect((await call("GET", `${S()}/examinations/${examId}`, user)).status).toBe(403);
      expect(
        (await call("POST", `${S()}/examinations`, user, {
          academicYearId: fx.year.id,
          name: "Intruder",
          markEntryOpensAt: hoursFromNow(1),
          markEntryClosesAt: hoursFromNow(2),
          classIds: [fx.classes.class6A.id],
        })).status,
      ).toBe(403);
      expect((await call("POST", `${S()}/examinations/${examId}/reopenings`, user, { closesAt: hoursFromNow(9), reason: "Intruder attempt" })).status).toBe(403);
    }
    // A Super Teacher naming their OWN school but another school's examination gets a plain 404.
    const res = await call("GET", `/schools/${other.school.id}/examinations/${examId}`, other.users.superTeacher);
    expect(res.status).toBe(404);
    const mutate = await call("POST", `/schools/${other.school.id}/examinations/${examId}/deadline-extensions`, other.users.superTeacher, {
      closesAt: hoursFromNow(99),
      reason: "Cross school attempt",
    });
    expect(mutate.status).toBe(404);
    const [row] = await db.select().from(examinationsTable).where(eq(examinationsTable.id, examId));
    expect(row?.markEntryClosesAt!.getTime()).toBeLessThan(Date.now() + 25 * 3_600_000);
  });

  it("a Super Teacher in school B cannot manage school A even if also a teacher in A", async () => {
    const dual = await createUser("dual");
    await addMembership(dual.id, fx.school.id, "teacher");
    await addMembership(dual.id, other.school.id, "super_teacher");
    const res = await call("POST", `${S()}/examinations`, dual, {
      academicYearId: fx.year.id,
      name: "Dual role",
      markEntryOpensAt: hoursFromNow(1),
      markEntryClosesAt: hoursFromNow(2),
      classIds: [fx.classes.class6A.id],
    });
    expect(res.status).toBe(403);
  });
});

describe("role permissions", () => {
  it("lets only Super Teachers write; teachers and HODs get 403 and nothing changes", async () => {
    const examId = await createExamViaApi("Permissions exam");
    await activate(examId);
    const alloc = await call("POST", `${S()}/examinations/${examId}/allocations`, fx.users.superTeacher, {
      teacherUserId: fx.users.teacher1.id,
      classIds: [fx.classes.class6A.id],
    });
    expect(alloc.status).toBe(201);
    const allocationId = alloc.body.classes.find((c: any) => c.label === "Standard 6A").allocationId as string;
    const [before] = await db.select().from(examinationsTable).where(eq(examinationsTable.id, examId));

    const attempts: Array<[string, string, unknown?]> = [
      ["PATCH", `${S()}/examinations/${examId}`, { name: "Hijacked" }],
      ["PUT", `${S()}/examinations/${examId}/status`, { status: "archived" }],
      ["POST", `${S()}/examinations/${examId}/deadline-extensions`, { closesAt: hoursFromNow(500), reason: "I would like more time" }],
      ["POST", `${S()}/examinations/${examId}/reopenings`, { closesAt: hoursFromNow(500), reason: "I would like more time" }],
      ["PUT", `${S()}/examinations/${examId}/results-visibility`, { published: true }],
      ["POST", `${S()}/examinations/${examId}/allocations`, { teacherUserId: fx.users.teacher2.id, classIds: [fx.classes.class6B.id] }],
      ["PATCH", `${S()}/examinations/${examId}/allocations/${allocationId}`, { teacherUserId: fx.users.teacher2.id }],
      ["DELETE", `${S()}/examinations/${examId}/allocations/${allocationId}`],
    ];
    for (const user of [fx.users.teacher1, fx.users.teacher2, fx.users.hod]) {
      for (const [method, path, body] of attempts) {
        const res = await call(method, path, user, body);
        expect(res.status, `${user.email} ${method} ${path}`).toBe(403);
      }
    }
    // Teacher cannot create either.
    expect(
      (await call("POST", `${S()}/examinations`, fx.users.teacher1, {
        academicYearId: fx.year.id, name: "Teacher made", markEntryOpensAt: hoursFromNow(1),
        markEntryClosesAt: hoursFromNow(2), classIds: [fx.classes.class6A.id],
      })).status,
    ).toBe(403);

    const [after] = await db.select().from(examinationsTable).where(eq(examinationsTable.id, examId));
    expect(after).toEqual(before);
    const allocations = await db.select().from(examinationTeacherAllocationsTable).where(eq(examinationTeacherAllocationsTable.examinationId, examId));
    expect(allocations).toHaveLength(1);
    expect(allocations[0]?.teacherUserId).toBe(fx.users.teacher1.id);
  });

  it("gives HODs read-only access and teachers a view limited to their own allocation", async () => {
    const examId = await createExamViaApi("Visibility exam");
    await activate(examId);
    await call("POST", `${S()}/examinations/${examId}/allocations`, fx.users.superTeacher, { teacherUserId: fx.users.teacher1.id, classIds: [fx.classes.class6A.id] });
    await call("POST", `${S()}/examinations/${examId}/allocations`, fx.users.superTeacher, { teacherUserId: fx.users.teacher2.id, classIds: [fx.classes.class6B.id] });

    const hodMonitor = await call("GET", `${S()}/examination-monitoring`, fx.users.hod);
    expect(hodMonitor.status).toBe(200);
    expect(hodMonitor.body.active.some((e: any) => e.id === examId)).toBe(true);

    const mine = await call("GET", `${S()}/examinations/${examId}`, fx.users.teacher1);
    expect(mine.status).toBe(200);
    expect(mine.body.examination.classes.map((c: any) => c.label)).toEqual(["Standard 6A"]);
    expect(mine.body.examination.allocatedTeachers.map((t: any) => t.userId)).toEqual([fx.users.teacher1.id]);
    expect(mine.body.deadlineChanges).toEqual([]);
    expect(JSON.stringify(mine.body)).not.toContain(fx.users.teacher2.id);

    const lapsed = await call("GET", `${S()}/examinations/${examId}`, fx.users.lapsedTeacher);
    expect(lapsed.status).toBe(403);
    const unallocated = await createUser("unallocated");
    await addMembership(unallocated.id, fx.school.id, "teacher");
    expect((await call("GET", `${S()}/examinations/${examId}`, unallocated)).status).toBe(404);
    expect((await call("GET", `${S()}/examinations`, unallocated)).body).toEqual([]);
  });
});

describe("backend mark-entry window enforcement", () => {
  it("locks teachers out before opening and after closing, with no frontend involved", async () => {
    const classId = fx.classes.class6A.id;
    const accessPath = (examId: string) => `${S()}/examinations/${examId}/classes/${classId}/mark-entry-access`;
    const allocate = (examId: string) =>
      call("POST", `${S()}/examinations/${examId}/allocations`, fx.users.superTeacher, { teacherUserId: fx.users.teacher1.id, classIds: [classId] });

    // Upcoming.
    const upcoming = await createExamViaApi("Window upcoming", 24, 48);
    await activate(upcoming);
    await allocate(upcoming);
    const early = await call("GET", accessPath(upcoming), fx.users.teacher1);
    expect(early.status).toBe(403);
    expect(early.body).toMatchObject({ code: "not_yet_open", phase: "upcoming" });

    // Open.
    const open = await createExamViaApi("Window open", -24, 24);
    await activate(open);
    await allocate(open);
    const during = await call("GET", accessPath(open), fx.users.teacher1);
    expect(during.status).toBe(200);
    expect(during.body).toMatchObject({ allowed: true, phase: "open" });

    // Only the allocated teacher, only for allocated classes.
    expect((await call("GET", accessPath(open), fx.users.teacher2)).body.code).toBe("not_allocated");
    expect((await call("GET", accessPath(open), fx.users.hod)).status).toBe(403);
    expect((await call("GET", accessPath(open), fx.users.superTeacher)).body.code).toBe("not_allocated");
    expect(
      (await call("GET", `${S()}/examinations/${open}/classes/${fx.classes.class5A.id}/mark-entry-access`, fx.users.teacher1)).body.code,
    ).toBe("class_not_in_examination");

    // Time passes: the stored closing time is now behind the server clock. No job runs.
    await pool.query("update examinations set mark_entry_closes_at = now() - interval '1 minute' where id = $1", [open]);
    const late = await call("GET", accessPath(open), fx.users.teacher1);
    expect(late.status).toBe(403);
    expect(late.body).toMatchObject({ code: "closed", phase: "closed" });
  });

  it("a teacher cannot extend or reopen, but a Super Teacher can, and access follows immediately", async () => {
    const classId = fx.classes.class6A.id;
    const examId = await createExamViaApi("Reopen over HTTP", -24, 24);
    await activate(examId);
    await call("POST", `${S()}/examinations/${examId}/allocations`, fx.users.superTeacher, { teacherUserId: fx.users.teacher1.id, classIds: [classId] });
    const accessPath = `${S()}/examinations/${examId}/classes/${classId}/mark-entry-access`;
    await pool.query("update examinations set mark_entry_closes_at = now() - interval '1 hour' where id = $1", [examId]);
    expect((await call("GET", accessPath, fx.users.teacher1)).status).toBe(403);

    const newDeadline = hoursFromNow(48);
    // Teacher attempts are refused and leave no trace.
    for (const route of ["reopenings", "deadline-extensions"]) {
      expect((await call("POST", `${S()}/examinations/${examId}/${route}`, fx.users.teacher1, { closesAt: newDeadline, reason: "Self-service extension" })).status).toBe(403);
    }
    expect((await call("GET", accessPath, fx.users.teacher1)).status).toBe(403);

    // Validation: reason required; wrong operation for the phase.
    const noReason = await call("POST", `${S()}/examinations/${examId}/reopenings`, fx.users.superTeacher, { closesAt: newDeadline, reason: "ok" });
    expect(noReason.status).toBe(400);
    const wrongOp = await call("POST", `${S()}/examinations/${examId}/deadline-extensions`, fx.users.superTeacher, { closesAt: newDeadline, reason: "Marking delayed" });
    expect(wrongOp.status).toBe(400);
    expect(wrongOp.body.error).toMatch(/Reopen/);

    const reopened = await call("POST", `${S()}/examinations/${examId}/reopenings`, fx.users.superTeacher, { closesAt: newDeadline, reason: "Scripts for 6A found late" });
    expect(reopened.status).toBe(200);
    expect(reopened.body.examination.phase).toBe("open");
    expect(reopened.body.deadlineChanges[0]).toMatchObject({
      kind: "reopening",
      reason: "Scripts for 6A found late",
      changedByUserId: fx.users.superTeacher.id,
    });
    expect((await call("GET", accessPath, fx.users.teacher1)).status).toBe(200);

    // Now a real extension while open.
    const extended = await call("POST", `${S()}/examinations/${examId}/deadline-extensions`, fx.users.superTeacher, { closesAt: hoursFromNow(96), reason: "Moderation meeting postponed" });
    expect(extended.status).toBe(200);
    expect(extended.body.deadlineChanges.map((c: any) => c.kind)).toEqual(["extension", "reopening"]);
    // The teacher is told, and the notice links to the examination.
    const notices = await call("GET", `/notifications`, fx.users.teacher1);
    const kinds = notices.body.filter((n: any) => n.examinationId === examId).map((n: any) => n.kind);
    expect(kinds).toEqual(expect.arrayContaining(["examination.allocated", "examination.reopened", "examination.deadline_extended"]));
    // And another teacher does not receive them.
    const others = await call("GET", `/notifications`, fx.users.teacher2);
    expect(others.body.filter((n: any) => n.examinationId === examId)).toEqual([]);
  });
});

describe("Super Teacher workflow and result publication over HTTP", () => {
  it("creates, activates, allocates, monitors and publishes", async () => {
    // Zone-less input, as the web form sends it: Gaborone wall-clock time.
    const localInTheFuture = (days: number) =>
      formatSchoolDateTime(new Date(Date.now() + days * 86_400_000)).replace(" ", "T");
    const opensLocal = localInTheFuture(5);
    const closesLocal = localInTheFuture(9);
    const created = await call("POST", `${S()}/examinations`, fx.users.superTeacher, {
      academicYearId: fx.year.id,
      name: "2026 Workflow Examination",
      markEntryOpensAt: opensLocal,
      markEntryClosesAt: closesLocal,
      classIds: [fx.classes.class6A.id],
      settings: { deadlineReminderHours: 12 },
    });
    expect(created.status).toBe(201);
    // Gaborone is UTC+2: the stored instant is two hours earlier than the same digits read as UTC.
    const storedOpens = new Date(created.body.examination.markEntryOpensAt).getTime();
    expect(new Date(`${opensLocal}:00Z`).getTime() - storedOpens).toBe(2 * 3_600_000);
    expect(new Date(created.body.examination.markEntryClosesAt).getTime()).toBe(parseSchoolDateTime(closesLocal)!.getTime());
    expect(created.body.examination.timezone).toBe("Africa/Gaborone");
    expect(created.body.examination.status).toBe("draft");
    const examId = created.body.examination.id as string;

    expect((await call("POST", `${S()}/examinations`, fx.users.superTeacher, {
      academicYearId: fx.year.id, name: "2026 workflow examination",
      markEntryOpensAt: opensLocal, markEntryClosesAt: closesLocal, classIds: [fx.classes.class6A.id],
    })).status).toBe(409);

    // Conflicting allocation is a 409; the class list shows the allocation.
    await call("POST", `${S()}/examinations/${examId}/allocations`, fx.users.superTeacher, { teacherUserId: fx.users.teacher1.id, classIds: [fx.classes.class6A.id] });
    const clash = await call("POST", `${S()}/examinations/${examId}/allocations`, fx.users.superTeacher, { teacherUserId: fx.users.teacher2.id, classIds: [fx.classes.class6A.id] });
    expect(clash.status).toBe(409);
    const list = await call("GET", `${S()}/examinations/${examId}/allocations`, fx.users.superTeacher);
    expect(list.body).toHaveLength(1);
    expect(list.body[0]).toMatchObject({ label: "Standard 6A", teacherUserId: fx.users.teacher1.id });

    const change = await call("PATCH", `${S()}/examinations/${examId}/allocations/${list.body[0].allocationId}`, fx.users.superTeacher, { teacherUserId: fx.users.teacher2.id });
    expect(change.status).toBe(200);
    expect(change.body[0].teacherUserId).toBe(fx.users.teacher2.id);
    const removed = await call("DELETE", `${S()}/examinations/${examId}/allocations/${list.body[0].allocationId}`, fx.users.superTeacher);
    expect(removed.status).toBe(200);
    expect(removed.body[0].teacherUserId).toBeNull();

    // Monitoring shows it as a draft until activated, then upcoming.
    let monitoring = await call("GET", `${S()}/examination-monitoring`, fx.users.superTeacher);
    expect(monitoring.body.drafts.map((e: any) => e.id)).toContain(examId);
    expect((await call("PUT", `${S()}/examinations/${examId}/status`, fx.users.superTeacher, { status: "active" })).status).toBe(200);
    monitoring = await call("GET", `${S()}/examination-monitoring`, fx.users.superTeacher);
    expect(monitoring.body.upcoming.map((e: any) => e.id)).toContain(examId);
    expect(monitoring.body.timezone).toBe("Africa/Gaborone");

    // Result publication is independent of the mark-entry window and gates student history.
    await db.insert(studentExamResultsTable).values({
      schoolId: fx.school.id,
      studentId: fx.students[0]!.student.id,
      enrollmentId: fx.students[0]!.enrollment.id,
      academicYearId: fx.year.id,
      examinationId: examId,
      subjectId: fx.subjects.english.id,
      marksAwarded: "55",
    });
    const historyPath = `${S()}/students/${fx.students[0]!.student.id}`;
    const resultsFor = async (user: TestUser) =>
      (await call("GET", historyPath, user)).body.examinationResults.filter((r: any) => r.examinationId === examId).length;
    expect(await resultsFor(fx.users.teacher1)).toBe(0);
    expect(await resultsFor(fx.users.hod)).toBe(0);
    expect(await resultsFor(fx.users.superTeacher)).toBe(1);

    const publish = await call("PUT", `${S()}/examinations/${examId}/results-visibility`, fx.users.superTeacher, { published: true });
    expect(publish.status).toBe(200);
    expect(publish.body.examination).toMatchObject({ resultsPublished: true, phase: "upcoming" });
    expect(await resultsFor(fx.users.teacher1)).toBe(1);
    expect(await resultsFor(fx.users.hod)).toBe(1);
    await call("PUT", `${S()}/examinations/${examId}/results-visibility`, fx.users.superTeacher, { published: false });
    expect(await resultsFor(fx.users.teacher1)).toBe(0);

    // Allocation notification exists with a link to the examination.
    const t1 = await db.select().from(notificationsTable).where(eq(notificationsTable.userId, fx.users.teacher1.id));
    expect(t1.some((n) => n.examinationId === examId && n.kind === "examination.allocated")).toBe(true);
  });
});
