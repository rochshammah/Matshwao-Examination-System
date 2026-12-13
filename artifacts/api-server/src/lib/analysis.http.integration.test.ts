import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { auditLogsTable, db, departmentsTable, examinationTeacherAllocationsTable, installAuditProtection, pool } from "@workspace/db";
import { cleanupKit, createFixture, createUser, type Fixture } from "./examinationTestKit";
import { buildAnalysisFixture, createAnalysedExam } from "./analysisTestKit";

process.env.LOG_LEVEL = "silent";

// Only Clerk's identity lookup is replaced; middleware, authorization, validation and the database are real.
vi.mock("@clerk/express", () => ({
  clerkMiddleware: () => (_req: unknown, _res: unknown, next: () => void) => next(),
  getAuth: (req: { headers: Record<string, string | undefined> }) => ({ userId: req.headers["x-test-clerk-id"] ?? null }),
  clerkClient: { users: { getUser: vi.fn() } },
}));

let server: Server;
let base: string;
let fx: Fixture;
let other: Fixture;
let kit: Awaited<ReturnType<typeof buildAnalysisFixture>>;
let draftId: string;
let publishedId: string;
type TestUser = { clerkUserId: string } | null;

beforeAll(async () => {
  await installAuditProtection(pool);
  const { default: app } = await import("../app");
  server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  fx = await createFixture();
  other = await createFixture();
  kit = await buildAnalysisFixture(fx);
  draftId = (await createAnalysedExam(fx, kit, { name: "Unpublished" })).id;
  publishedId = (await createAnalysedExam(fx, kit, { name: "Published", publish: true })).id;
  await db.insert(examinationTeacherAllocationsTable).values({
    schoolId: fx.school.id, academicYearId: fx.year.id, examinationId: publishedId, classId: kit.classIds["6A"],
    teacherUserId: fx.users.teacher1.id, assignedByUserId: fx.users.superTeacher.id,
  });
  const [upper] = await db.select().from(departmentsTable).where(and(eq(departmentsTable.schoolId, fx.school.id), eq(departmentsTable.name, "Upper Department")));
  await db.update(departmentsTable).set({ headOfDepartmentUserId: fx.users.hod.id }).where(eq(departmentsTable.id, upper!.id));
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
const S = () => `/schools/${fx.school.id}`;
const analysis = (exam: string, user: TestUser, scope: object) => call("POST", `${S()}/examinations/${exam}/analysis`, user, { scope });
const school = { level: "school" };
const cls = (key: "6A" | "6B" | "7A") => ({ level: "class", id: kit.classIds[key] });

describe("authentication and integrity", () => {
  it("rejects unauthenticated, cross-origin, inactive and malformed requests", async () => {
    const id = publishedId;
    const routes: Array<[string, string, unknown?]> = [
      ["GET", `${S()}/examinations/${id}/analysis-scopes`],
      ["POST", `${S()}/examinations/${id}/analysis`, { scope: school }],
      ["POST", `${S()}/examinations/${id}/rankings`, { scope: school }],
      ["GET", `${S()}/examinations/${id}/performance-alerts`],
      ["POST", `${S()}/analysis/comparisons`, {}],
      ["GET", `${S()}/analysis-settings`], ["PUT", `${S()}/analysis-settings`, {}],
      ["GET", `${S()}/alert-rules`], ["POST", `${S()}/alert-rules`, {}],
      ["PATCH", `${S()}/alert-rules/${id}`, {}], ["DELETE", `${S()}/alert-rules/${id}`],
    ];
    for (const [method, path, body] of routes) expect((await call(method, path, null, body)).status, `${method} ${path}`).toBe(401);
    expect((await call("POST", `${S()}/alert-rules`, fx.users.superTeacher, {}, { origin: "https://evil.example" })).status).toBe(403);
    const pending = await createUser("pending-analysis", { status: "pending" });
    expect((await analysis(publishedId, pending, school)).status).toBe(403);
    expect((await call("POST", `${S()}/examinations/${id}/analysis`, fx.users.superTeacher, {})).status).toBe(400);
    expect((await analysis(id, fx.users.superTeacher, { level: "galaxy" })).status).toBe(400);
    expect((await analysis(id, fx.users.superTeacher, { level: "class" })).status).toBe(400);
    expect((await analysis(id, fx.users.superTeacher, { level: "class", id: "not-a-uuid" })).status).toBe(400);
  });
});

describe("school isolation", () => {
  it("denies other schools and non-members, and never leaks another school's examination", async () => {
    const outsider = await createUser("outsider-analysis");
    for (const user of [outsider, other.users.superTeacher, other.users.teacher1]) {
      expect((await analysis(publishedId, user, school)).status).toBe(403);
      expect((await call("GET", `${S()}/alert-rules`, user)).status).toBe(403);
      expect((await call("GET", `${S()}/analysis-settings`, user)).status).toBe(403);
    }
    // A Super Teacher naming THEIR school with another school's examination gets 404, and no data.
    const res = await call("POST", `/schools/${other.school.id}/examinations/${publishedId}/analysis`, other.users.superTeacher, { scope: school });
    expect(res.status).toBe(404);
    expect(JSON.stringify(res.body)).not.toContain("Learner");
    const cmp = await call("POST", `/schools/${other.school.id}/analysis/comparisons`, other.users.superTeacher, { baseExaminationId: draftId, otherExaminationId: publishedId, scope: school });
    expect(cmp.status).toBe(404);
  });
});

describe("Super Teacher analysis", () => {
  it("returns subject, gender, overall and completeness figures, even before publication", async () => {
    const res = await analysis(draftId, fx.users.superTeacher, school);
    expect(res.status).toBe(200);
    expect(res.body.examination).toMatchObject({ name: "Unpublished", resultsPublished: false });
    expect(res.body.scope).toMatchObject({ level: "school", label: "Whole school", studentCount: 10, classCount: 3 });
    expect(res.body.markCounts).toEqual({ expected: 30, entered: 23, enteredZero: 4, pending: 7 });
    const english = res.body.subjects.find((s: any) => s.subjectName === "English");
    expect(english.stats.combined).toMatchObject({ assessed: 8, pending: 2, enteredZero: 2 });
    expect(english.stats.boys.assessed).toBe(4);
    expect(english.stats.girls.assessed).toBe(3);
    expect(english.stats.combined.gradeDistribution).toHaveLength(21);
    expect(res.body.definitions).toMatchObject({ ab: ["A", "B"], abc: ["A", "B", "C"], deu: ["D", "E", "U"] });
    expect(res.body.overall.completionIncludingCapa).toMatchObject({ students: 10, complete: 7 });
    expect(res.body.classes.map((c: any) => c.label)).toEqual(["Standard 6A", "Standard 6B", "Standard 7A"]);
    const dept = await call("POST", `${S()}/examinations/${draftId}/analysis`, fx.users.superTeacher, { scope: { level: "standard", id: kit.std6 } });
    expect(dept.body.scope.studentCount).toBe(7);
  });
  it("ranks over HTTP, with incomplete students unranked", async () => {
    const res = await call("POST", `${S()}/examinations/${draftId}/rankings`, fx.users.superTeacher, { scope: cls("6B") });
    expect(res.status).toBe(200);
    expect(res.body.rows.find((r: any) => r.fullName === "Learner b1").rank).toBe(1);
    expect(res.body.rows.find((r: any) => r.fullName === "Learner b2")).toMatchObject({ rank: null });
    const scopes = await call("GET", `${S()}/examinations/${draftId}/analysis-scopes`, fx.users.superTeacher);
    expect(scopes.body.scopes).toHaveLength(7);
    expect(scopes.body.subjects.map((s: any) => s.subjectName)).toEqual(["Art", "English", "Mathematics"]);
    const subjectRank = await call("POST", `${S()}/examinations/${draftId}/rankings`, fx.users.superTeacher, { scope: school, subjectId: scopes.body.subjects[2].subjectId });
    expect(subjectRank.body).toMatchObject({ kind: "subject", subject: { subjectName: "Mathematics" } });
  });
});

describe("teachers and heads of department", () => {
  it("cannot see unpublished results at all", async () => {
    for (const user of [fx.users.teacher1, fx.users.hod]) {
      expect((await analysis(draftId, user, cls("6A"))).status).toBe(403);
      expect((await call("POST", `${S()}/examinations/${draftId}/rankings`, user, { scope: cls("6A") })).status).toBe(403);
      const scopes = await call("GET", `${S()}/examinations/${draftId}/analysis-scopes`, user);
      expect(scopes.body).toMatchObject({ available: false, scopes: [] });
    }
  });
  it("sees only their own class once published, and nothing wider", async () => {
    const own = await analysis(publishedId, fx.users.teacher1, cls("6A"));
    expect(own.status).toBe(200);
    expect(own.body.scope.label).toBe("Standard 6A");
    expect(own.body.scope.studentCount).toBe(4);
    for (const scope of [cls("6B"), cls("7A"), school, { level: "standard", id: kit.std6 }]) {
      const res = await analysis(publishedId, fx.users.teacher1, scope);
      expect(res.status, JSON.stringify(scope)).toBe(403);
      expect(JSON.stringify(res.body)).not.toContain("Learner b");
    }
    expect((await call("POST", `${S()}/examinations/${publishedId}/rankings`, fx.users.teacher1, { scope: cls("6B") })).status).toBe(403);
    expect((await analysis(publishedId, fx.users.teacher2, cls("6A"))).status).toBe(403); // not allocated
    const scopes = await call("GET", `${S()}/examinations/${publishedId}/analysis-scopes`, fx.users.teacher1);
    expect(scopes.body.scopes.map((s: any) => s.label)).toEqual(["Standard 6A"]);
    expect((await call("GET", `${S()}/examinations/${publishedId}/performance-alerts`, fx.users.teacher1)).status).toBe(403);
    expect((await call("POST", `${S()}/analysis/comparisons`, fx.users.teacher1, { baseExaminationId: draftId, otherExaminationId: publishedId, scope: cls("6A") })).status).toBe(403);
  });
  it("lets the head of department analyse their department but not the whole school", async () => {
    expect((await analysis(publishedId, fx.users.hod, { level: "department", id: (await db.select().from(departmentsTable).where(eq(departmentsTable.name, "Upper Department")).then((r) => r.find((d) => d.schoolId === fx.school.id)!.id)) })).status).toBe(200);
    expect((await analysis(publishedId, fx.users.hod, cls("7A"))).status).toBe(200);
    expect((await analysis(publishedId, fx.users.hod, school)).status).toBe(403);
    expect((await call("GET", `${S()}/examinations/${publishedId}/performance-alerts`, fx.users.hod)).status).toBe(200);
    expect((await call("POST", `${S()}/analysis/comparisons`, fx.users.hod, { baseExaminationId: draftId, otherExaminationId: publishedId, scope: cls("6A") })).status).toBe(403); // draftId unpublished
  });
});

describe("settings and alert rules", () => {
  it("only a Super Teacher can change definitions and thresholds; every change is audited", async () => {
    expect((await call("GET", `${S()}/analysis-settings`, fx.users.teacher1)).status).toBe(200);
    const groups = { ab: ["A", "B"], abc: ["A", "B", "C", "D"], deu: ["E", "U"] };
    for (const user of [fx.users.teacher1, fx.users.hod]) {
      expect((await call("PUT", `${S()}/analysis-settings`, user, groups)).status).toBe(403);
      expect((await call("GET", `${S()}/alert-rules`, user)).status).toBe(403);
      expect((await call("POST", `${S()}/alert-rules`, user, { name: "Sneaky", metric: "subject_average", direction: "below", threshold: 1, level: "class", minimumAssessed: 1, severity: "warning", isActive: true })).status).toBe(403);
    }
    expect((await call("PUT", `${S()}/analysis-settings`, fx.users.superTeacher, { ab: [], abc: ["A"], deu: ["U"] })).status).toBe(400);
    const saved = await call("PUT", `${S()}/analysis-settings`, fx.users.superTeacher, groups);
    expect(saved.body).toMatchObject({ ...groups, isDefault: false });
    expect((await analysis(draftId, fx.users.superTeacher, school)).body.definitions.abc).toEqual(["A", "B", "C", "D"]);

    const rule = { name: "Low maths", metric: "subject_average", direction: "below", threshold: 55, level: "class", subjectId: fx.subjects.maths.id, minimumAssessed: 2, severity: "critical", isActive: true };
    const created = await call("POST", `${S()}/alert-rules`, fx.users.superTeacher, rule);
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ name: "Low maths", threshold: 55, severity: "critical" });
    expect((await call("POST", `${S()}/alert-rules`, fx.users.superTeacher, { ...rule, threshold: 150 })).status).toBe(400);
    const alerts = await call("GET", `${S()}/examinations/${draftId}/performance-alerts`, fx.users.superTeacher);
    expect(alerts.status).toBe(200);
    expect(alerts.body.rulesEvaluated).toBe(1);
    // 6A maths: (70+40+50)/300 = 53.3% < 55 -> alert; 6B 60% ; 7A (72+40+0)/240 = 46.7% -> alert
    expect(alerts.body.alerts.map((a: any) => a.targetLabel).sort()).toEqual(["Standard 6A", "Standard 7A"]);
    const patched = await call("PATCH", `${S()}/alert-rules/${created.body.id}`, fx.users.superTeacher, { ...rule, threshold: 50 });
    expect(patched.body.threshold).toBe(50);
    expect((await call("GET", `${S()}/examinations/${draftId}/performance-alerts`, fx.users.superTeacher)).body.alerts.map((a: any) => a.targetLabel)).toEqual(["Standard 7A"]);
    expect((await call("PATCH", `${S()}/alert-rules/00000000-0000-4000-8000-000000000001`, fx.users.superTeacher, rule)).status).toBe(404);
    expect((await call("DELETE", `${S()}/alert-rules/${created.body.id}`, fx.users.teacher1)).status).toBe(403);
    expect((await call("DELETE", `${S()}/alert-rules/${created.body.id}`, fx.users.superTeacher)).status).toBe(204);
    expect((await call("GET", `${S()}/alert-rules`, fx.users.superTeacher)).body).toEqual([]);
    expect((await call("GET", `${S()}/examinations/${draftId}/performance-alerts`, fx.users.superTeacher)).body).toMatchObject({ rulesEvaluated: 0, alerts: [] });

    const actions = (await db.select().from(auditLogsTable).where(eq(auditLogsTable.schoolId, fx.school.id))).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(["analysis.settings_updated", "analysis.alert_rule_created", "analysis.alert_rule_updated", "analysis.alert_rule_deleted"]));
  });
});

describe("comparison over HTTP", () => {
  it("compares two examinations for a Super Teacher and reports differences", async () => {
    const res = await call("POST", `${S()}/analysis/comparisons`, fx.users.superTeacher, { baseExaminationId: draftId, otherExaminationId: publishedId, scope: school });
    expect(res.status).toBe(200);
    expect(res.body.base.name).toBe("Unpublished");
    expect(res.body.other.name).toBe("Published");
    expect(res.body.gradeScalesMatch).toBe(true);
    expect(res.body.overallComparable).toBe(true);
    expect(res.body.subjects.map((s: any) => s.subjectName)).toEqual(["Art", "English", "Mathematics"]);
    expect(res.body.subjects[1].average.change).toBe(0);
    expect(res.body.participation).toMatchObject({ baseStudents: 10, otherStudents: 10 });
    expect((await call("POST", `${S()}/analysis/comparisons`, fx.users.superTeacher, { baseExaminationId: draftId, otherExaminationId: draftId, scope: school })).status).toBe(400);
  });
});
