import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  auditLogsTable,
  db,
  examinationMarkAuditsTable,
  installAuditProtection,
  pool,
  studentExamResultsTable,
  withAuditMaintenance,
} from "@workspace/db";
import {
  allocateTeacherToClasses,
  changeAllocationTeacher,
} from "./examinationAllocations";
import { ExaminationError } from "./examinationErrors";
import {
  changeMarkEntryDeadline,
  createExamination,
  setExaminationStatus,
} from "./examinationService";
import { getExaminationMonitoring } from "./examinationQueries";
import { parseSchoolDateTime } from "./examinationWindow";
import {
  getMarkAuditTrail,
  getMarksSheet,
  getTeacherDashboard,
  saveSubjectMarks,
  type MarkSaveOutcome,
} from "./marksService";
import { getStudentHistory } from "./studentQueries";
import { cleanupKit, createFixture, type Fixture } from "./examinationTestKit";

const at = (local: string) => parseSchoolDateTime(local)!;
const OPENS = at("2026-06-01T08:00");
const CLOSES = at("2026-06-12T16:30");
const BEFORE_OPEN = at("2026-05-31T23:59");
const DURING = at("2026-06-05T10:00");
const AFTER_CLOSE = at("2026-06-13T09:00");

let fx: Fixture;
let examId: string;
let counter = 0;

beforeAll(async () => {
  await installAuditProtection(pool);
  fx = await createFixture();
});
afterAll(async () => {
  await cleanupKit();
  await pool.end();
});

const sc = () => fx.users.superTeacher.id;
const t1 = () => fx.users.teacher1.id;
const t2 = () => fx.users.teacher2.id;
const class6A = () => fx.classes.class6A.id;
const class6B = () => fx.classes.class6B.id;
const enr = (i: number) => fx.students[i]!.enrollment.id;

/** A fresh active examination with 6A and 6B; 6A allocated to teacher1, 6B to teacher2. */
async function openExam(overrides: Partial<Parameters<typeof createExamination>[0]> = {}) {
  const exam = await createExamination({
    schoolId: fx.school.id,
    actorUserId: sc(),
    academicYearId: fx.year.id,
    name: `Marks exam ${++counter}`,
    markEntryOpensAt: OPENS,
    markEntryClosesAt: CLOSES,
    classIds: [class6A(), class6B()],
    ...overrides,
  });
  await setExaminationStatus({
    schoolId: fx.school.id, examinationId: exam.id, actorUserId: sc(), status: "active", now: BEFORE_OPEN,
  });
  const base = { schoolId: fx.school.id, examinationId: exam.id, actorUserId: sc() };
  await allocateTeacherToClasses({ ...base, teacherUserId: t1(), classIds: [class6A()] });
  await allocateTeacherToClasses({ ...base, teacherUserId: t2(), classIds: [class6B()] });
  return exam.id;
}

const save = (
  entries: Array<{ enrollmentId: string; marks: number | null; expectedVersion: number | null }>,
  options: { exam?: string; subject?: string; cls?: string; user?: string; now?: Date } = {},
) =>
  saveSubjectMarks({
    schoolId: fx.school.id,
    examinationId: options.exam ?? examId,
    classId: options.cls ?? class6A(),
    subjectId: options.subject ?? fx.subjects.english.id,
    userId: options.user ?? t1(),
    entries,
    now: options.now ?? DURING,
  });

const stored = async (exam: string, enrollmentId: string, subjectId = fx.subjects.english.id) => {
  const [row] = await db
    .select()
    .from(studentExamResultsTable)
    .where(and(eq(studentExamResultsTable.examinationId, exam), eq(studentExamResultsTable.enrollmentId, enrollmentId), eq(studentExamResultsTable.subjectId, subjectId)));
  return row;
};
const auditFor = (exam: string, enrollmentId: string) =>
  db.select().from(examinationMarkAuditsTable).where(and(eq(examinationMarkAuditsTable.examinationId, exam), eq(examinationMarkAuditsTable.enrollmentId, enrollmentId))).orderBy(examinationMarkAuditsTable.newVersion);

async function rejects(promise: Promise<unknown>, code: string, detailCode?: string) {
  const error = await promise.then(() => null, (e: unknown) => e);
  expect(error).toBeInstanceOf(ExaminationError);
  expect((error as ExaminationError).code).toBe(code);
  if (detailCode) expect((error as ExaminationError).details?.code).toBe(detailCode);
}

const only = (outcomes: MarkSaveOutcome[]) => {
  expect(outcomes).toHaveLength(1);
  return outcomes[0]!;
};

beforeAll(async () => {
  examId = await openExam();
});

describe("mark entry and editing", () => {
  it("creates a mark, returns version 1, and audits the creation", async () => {
    const outcome = only(await save([{ enrollmentId: enr(0), marks: 72.5, expectedVersion: null }]));
    expect(outcome).toMatchObject({ status: "saved", marks: 72.5, version: 1 });
    const row = await stored(examId, enr(0));
    expect(Number(row?.marksAwarded)).toBe(72.5);
    expect(row).toMatchObject({ version: 1, classId: class6A(), updatedByUserId: t1() });
    expect(row?.grade).not.toBeNull(); // graded from the configuration snapshot

    const [audit] = await auditFor(examId, enr(0));
    expect(audit).toMatchObject({
      action: "created", previousMarks: null, newMarks: "72.50", maximumMarks: "100.00",
      changedByUserId: t1(), schoolId: fx.school.id, examinationId: examId, classId: class6A(),
      studentId: fx.students[0]!.student.id, subjectId: fx.subjects.english.id, newVersion: 1,
    });
    expect(audit?.createdAt).toBeInstanceOf(Date);
  });

  it("edits a mark, bumps the version, and records previous and new values", async () => {
    const outcome = only(await save([{ enrollmentId: enr(0), marks: 80, expectedVersion: 1 }]));
    expect(outcome).toMatchObject({ status: "saved", marks: 80, version: 2 });
    const trail = await auditFor(examId, enr(0));
    expect(trail.map((a) => a.action)).toEqual(["created", "updated"]);
    expect(trail[1]).toMatchObject({ previousMarks: "72.50", newMarks: "80.00", previousVersion: 1, newVersion: 2 });
  });

  it("does not write or audit anything when the value is unchanged", async () => {
    const before = (await auditFor(examId, enr(0))).length;
    const outcome = only(await save([{ enrollmentId: enr(0), marks: 80, expectedVersion: 2 }]));
    expect(outcome).toMatchObject({ status: "unchanged", marks: 80, version: 2 });
    expect((await auditFor(examId, enr(0))).length).toBe(before);
  });

  it("saves a batch where each student gets an independent outcome", async () => {
    const id = await openExam();
    const outcomes = await save(
      [
        { enrollmentId: enr(0), marks: 55, expectedVersion: null },
        { enrollmentId: enr(1), marks: 101, expectedVersion: null },
      ],
      { exam: id },
    );
    expect(outcomes.map((o) => o.status)).toEqual(["saved", "rejected"]);
    expect(await stored(id, enr(1))).toBeUndefined();
    expect(Number((await stored(id, enr(0)))?.marksAwarded)).toBe(55);
  });
});

describe("blank is not zero", () => {
  it("stores zero as a real mark and counts it as entered", async () => {
    const id = await openExam();
    const outcome = only(await save([{ enrollmentId: enr(0), marks: 0, expectedVersion: null }], { exam: id }));
    expect(outcome).toMatchObject({ status: "saved", marks: 0, version: 1 });
    const row = await stored(id, enr(0));
    expect(row?.marksAwarded).toBe("0.00");
    expect(row?.marksAwarded).not.toBeNull();
    expect((await auditFor(id, enr(0)))[0]).toMatchObject({ action: "created", newMarks: "0.00", previousMarks: null });

    const dashboard = await getTeacherDashboard({ schoolId: fx.school.id, userId: t1(), now: DURING });
    const cls = dashboard.examinations.find((e) => e.examinationId === id)!.classes[0]!;
    expect(cls.subjects.find((s) => s.subjectName === "English")).toMatchObject({ entered: 1, expected: 2, outstanding: 1 });
  });

  it("never creates a row for a blank that was never entered", async () => {
    const id = await openExam();
    const outcome = only(await save([{ enrollmentId: enr(1), marks: null, expectedVersion: null }], { exam: id }));
    expect(outcome).toMatchObject({ status: "unchanged", marks: null, version: null });
    expect(await stored(id, enr(1))).toBeUndefined();
    expect(await auditFor(id, enr(1))).toHaveLength(0);
  });

  it("keeps a cleared mark as NULL (not 0), audits it, and excludes it from progress", async () => {
    const id = await openExam();
    await save([{ enrollmentId: enr(0), marks: 64, expectedVersion: null }], { exam: id });
    const cleared = only(await save([{ enrollmentId: enr(0), marks: null, expectedVersion: 1 }], { exam: id }));
    expect(cleared).toMatchObject({ status: "saved", marks: null, version: 2 });
    const row = await stored(id, enr(0));
    expect(row?.marksAwarded).toBeNull();
    expect(row?.grade).toBeNull();
    expect(row?.version).toBe(2);
    expect((await auditFor(id, enr(0))).map((a) => a.action)).toEqual(["created", "cleared"]);
    expect((await auditFor(id, enr(0)))[1]).toMatchObject({ previousMarks: "64.00", newMarks: null });

    // Blank shows as blank on the sheet, is not counted as entered, and is hidden from results.
    const sheet = await getMarksSheet({ schoolId: fx.school.id, examinationId: id, classId: class6A(), userId: t1(), scope: "teacher", now: DURING });
    expect(sheet.entries.find((e) => e.enrollmentId === enr(0))).toMatchObject({ marks: null, version: 2 });
    expect(sheet.subjects.find((s) => s.subjectName === "English")?.entered).toBe(0);
    const monitoring = await getExaminationMonitoring({ schoolId: fx.school.id, viewer: { userId: sc(), scope: "manager" }, now: DURING });
    expect(monitoring.active.find((e) => e.id === id)?.progress.entered).toBe(0);
    const history = await getStudentHistory(fx.school.id, fx.students[0]!.student.id, undefined, { includeUnpublishedResults: true });
    expect(history!.examinationResults.some((r) => r.examinationId === id)).toBe(false);

    // Entering a zero after clearing is a real, different state from blank.
    const zero = only(await save([{ enrollmentId: enr(0), marks: 0, expectedVersion: 2 }], { exam: id }));
    expect(zero).toMatchObject({ status: "saved", marks: 0, version: 3 });
    expect((await stored(id, enr(0)))?.marksAwarded).toBe("0.00");
    const history2 = await getStudentHistory(fx.school.id, fx.students[0]!.student.id, undefined, { includeUnpublishedResults: true });
    expect(history2!.examinationResults.find((r) => r.examinationId === id)?.marksAwarded).toBe(0);
  });
});

describe("validation on the backend", () => {
  it("rejects negative, over-maximum, non-numeric and over-precise marks without storing anything", async () => {
    const id = await openExam();
    const cases: Array<[unknown, string]> = [
      [-1, "negative"], [100.5, "exceeds_maximum"], [101, "exceeds_maximum"],
      ["50" as unknown as number, "not_numeric"], [Number.NaN, "not_numeric"], [10.123, "too_many_decimals"],
    ];
    for (const [marks, code] of cases) {
      const outcome = only(await save([{ enrollmentId: enr(0), marks: marks as number, expectedVersion: null }], { exam: id }));
      expect(outcome).toMatchObject({ status: "rejected", code });
    }
    expect(await stored(id, enr(0))).toBeUndefined();
    expect(await auditFor(id, enr(0))).toHaveLength(0);
    // The boundary itself is valid.
    expect(only(await save([{ enrollmentId: enr(0), marks: 100, expectedVersion: null }], { exam: id })).status).toBe("saved");
  });

  it("validates against the examination-specific configured maximum", async () => {
    const id = await openExam({
      subjectOverrides: [{ subjectId: fx.subjects.english.id, standardId: fx.standardId(6), maximumMarks: 50 }],
    });
    expect(only(await save([{ enrollmentId: enr(0), marks: 51, expectedVersion: null }], { exam: id }))).toMatchObject({ status: "rejected", code: "exceeds_maximum" });
    expect(only(await save([{ enrollmentId: enr(0), marks: 50, expectedVersion: null }], { exam: id })).status).toBe("saved");
    // Mathematics is still out of 100.
    expect(only(await save([{ enrollmentId: enr(0), marks: 99, expectedVersion: null }], { exam: id, subject: fx.subjects.maths.id })).status).toBe("saved");
    expect((await auditFor(id, enr(0)))[0]?.maximumMarks).toBe("50.00");
  });

  it("rejects subjects outside the examination, students outside the class, and bad requests", async () => {
    const id = await openExam();
    await rejects(save([{ enrollmentId: enr(0), marks: 5, expectedVersion: null }], { exam: id, subject: fx.subjects.art.id }), "validation");
    const stranger = only(await save([{ enrollmentId: "00000000-0000-4000-8000-000000000009", marks: 5, expectedVersion: null }], { exam: id }));
    expect(stranger).toMatchObject({ status: "rejected", code: "not_in_class" });
    await rejects(save([{ enrollmentId: enr(0), marks: 1, expectedVersion: null }, { enrollmentId: enr(0), marks: 2, expectedVersion: null }], { exam: id }), "validation");
    await rejects(save(Array.from({ length: 301 }, (_, i) => ({ enrollmentId: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`, marks: 1, expectedVersion: null })), { exam: id }), "validation");
  });
});

describe("concurrent editing", () => {
  it("reports a conflict, with the latest value, instead of overwriting a newer change", async () => {
    const id = await openExam();
    await save([{ enrollmentId: enr(0), marks: 40, expectedVersion: null }], { exam: id }); // v1
    // Tab A and Tab B both loaded v1. B saves first.
    await save([{ enrollmentId: enr(0), marks: 45, expectedVersion: 1 }], { exam: id }); // v2
    const stale = only(await save([{ enrollmentId: enr(0), marks: 99, expectedVersion: 1 }], { exam: id }));
    expect(stale).toMatchObject({ status: "conflict", marks: 45, version: 2, updatedByName: "Test teacher1" });
    expect((stale as { message: string }).message).toMatch(/changed by someone else/);
    expect(Number((await stored(id, enr(0)))?.marksAwarded)).toBe(45); // untouched
    expect((await auditFor(id, enr(0))).map((a) => a.newVersion)).toEqual([1, 2]); // no audit for the refused write

    // After reloading, the teacher can change it deliberately.
    expect(only(await save([{ enrollmentId: enr(0), marks: 99, expectedVersion: 2 }], { exam: id }))).toMatchObject({ status: "saved", version: 3 });
  });

  it("treats someone else typing the same value as unchanged, not a conflict", async () => {
    const id = await openExam();
    await save([{ enrollmentId: enr(0), marks: 40, expectedVersion: null }], { exam: id });
    await save([{ enrollmentId: enr(0), marks: 45, expectedVersion: 1 }], { exam: id });
    expect(only(await save([{ enrollmentId: enr(0), marks: 45, expectedVersion: 1 }], { exam: id }))).toMatchObject({ status: "unchanged", marks: 45, version: 2 });
  });

  it("flags a stale blank: someone entered the mark after you saw it empty", async () => {
    const id = await openExam();
    await save([{ enrollmentId: enr(1), marks: 70, expectedVersion: null }], { exam: id });
    const outcome = only(await save([{ enrollmentId: enr(1), marks: 10, expectedVersion: null }], { exam: id }));
    expect(outcome).toMatchObject({ status: "conflict", marks: 70, version: 1 });
    expect(Number((await stored(id, enr(1)))?.marksAwarded)).toBe(70);
  });

  it("lets exactly one of two simultaneous first-time saves win", async () => {
    const id = await openExam();
    const [a, b] = await Promise.all([
      save([{ enrollmentId: enr(0), marks: 11, expectedVersion: null }], { exam: id }),
      save([{ enrollmentId: enr(0), marks: 22, expectedVersion: null }], { exam: id }),
    ]);
    const statuses = [only(a).status, only(b).status].sort();
    expect(statuses).toEqual(["conflict", "saved"]);
    expect(await auditFor(id, enr(0))).toHaveLength(1);
    expect((await stored(id, enr(0)))?.version).toBe(1);
  });

  it("lets exactly one of two simultaneous edits of the same version win", async () => {
    const id = await openExam();
    await save([{ enrollmentId: enr(0), marks: 30, expectedVersion: null }], { exam: id });
    const [a, b] = await Promise.all([
      save([{ enrollmentId: enr(0), marks: 31, expectedVersion: 1 }], { exam: id }),
      save([{ enrollmentId: enr(0), marks: 32, expectedVersion: 1 }], { exam: id }),
    ]);
    expect([only(a).status, only(b).status].sort()).toEqual(["conflict", "saved"]);
    const row = await stored(id, enr(0));
    expect(row?.version).toBe(2);
    expect((await auditFor(id, enr(0))).map((x) => x.newVersion)).toEqual([1, 2]);
  });
});

describe("deadline locking", () => {
  it("refuses entry before opening and after closing, writing nothing", async () => {
    const id = await openExam();
    const entry = [{ enrollmentId: enr(0), marks: 50, expectedVersion: null }];
    await rejects(save(entry, { exam: id, now: BEFORE_OPEN }), "locked", "not_yet_open");
    await rejects(save(entry, { exam: id, now: new Date(OPENS.getTime() - 1) }), "locked", "not_yet_open");
    expect(only(await save(entry, { exam: id, now: OPENS })).status).toBe("saved");
    await rejects(save([{ enrollmentId: enr(0), marks: 60, expectedVersion: 1 }], { exam: id, now: CLOSES }), "locked", "closed");
    await rejects(save([{ enrollmentId: enr(0), marks: 60, expectedVersion: 1 }], { exam: id, now: AFTER_CLOSE }), "locked", "closed");
    expect(Number((await stored(id, enr(0)))?.marksAwarded)).toBe(50);
    expect(await auditFor(id, enr(0))).toHaveLength(1);
  });

  it("unlocks after a reopening and locks again at the new deadline", async () => {
    const id = await openExam();
    const entry = [{ enrollmentId: enr(0), marks: 33, expectedVersion: null }];
    await rejects(save(entry, { exam: id, now: AFTER_CLOSE }), "locked", "closed");
    const newDeadline = at("2026-06-20T12:00");
    await changeMarkEntryDeadline({ kind: "reopening", schoolId: fx.school.id, examinationId: id, actorUserId: sc(), newClosesAt: newDeadline, reason: "Late scripts found", now: AFTER_CLOSE });
    expect(only(await save(entry, { exam: id, now: AFTER_CLOSE })).status).toBe("saved");
    await rejects(save([{ enrollmentId: enr(0), marks: 34, expectedVersion: 1 }], { exam: id, now: newDeadline }), "locked", "closed");
  });

  it("gives read-only access to the sheet once closed", async () => {
    const id = await openExam();
    await save([{ enrollmentId: enr(0), marks: 12, expectedVersion: null }], { exam: id });
    const sheet = await getMarksSheet({ schoolId: fx.school.id, examinationId: id, classId: class6A(), userId: t1(), scope: "teacher", now: AFTER_CLOSE });
    expect(sheet.access).toMatchObject({ canEdit: false, code: "closed" });
    expect(sheet.entries.find((e) => e.enrollmentId === enr(0))?.marks).toBe(12);
    const open = await getMarksSheet({ schoolId: fx.school.id, examinationId: id, classId: class6A(), userId: t1(), scope: "teacher", now: DURING });
    expect(open.access).toMatchObject({ canEdit: true, code: null });
  });
});

describe("teacher class restrictions", () => {
  it("only the allocated teacher can save, and only for the allocated class", async () => {
    const id = await openExam();
    const entry = [{ enrollmentId: enr(0), marks: 50, expectedVersion: null }];
    await rejects(save(entry, { exam: id, user: t2() }), "locked", "not_allocated"); // wrong teacher for 6A
    await rejects(save(entry, { exam: id, user: t1(), cls: class6B() }), "locked", "not_allocated"); // right teacher, wrong class
    await rejects(save(entry, { exam: id, user: sc() }), "locked", "not_allocated"); // managers do not enter marks
    await rejects(save(entry, { exam: id, cls: fx.classes.class5A.id }), "locked", "class_not_in_examination");
    expect(await stored(id, enr(0))).toBeUndefined();
  });

  it("a student of 6A cannot be saved through 6B, even by 6B's teacher", async () => {
    const id = await openExam();
    const outcome = only(await save([{ enrollmentId: enr(0), marks: 50, expectedVersion: null }], { exam: id, user: t2(), cls: class6B() }));
    expect(outcome).toMatchObject({ status: "rejected", code: "not_in_class" });
    expect(await stored(id, enr(0))).toBeUndefined();
  });

  it("the sheet and dashboard expose only allocated classes", async () => {
    const id = await openExam();
    await rejects(getMarksSheet({ schoolId: fx.school.id, examinationId: id, classId: class6A(), userId: t2(), scope: "teacher", now: DURING }), "forbidden", "not_allocated");
    const dash1 = await getTeacherDashboard({ schoolId: fx.school.id, userId: t1(), now: DURING });
    const mine = dash1.examinations.find((e) => e.examinationId === id)!;
    expect(mine.classes.map((c) => c.label)).toEqual(["Standard 6A"]);
    expect(mine).toMatchObject({ phase: "open", canEnterMarks: true });
    expect(mine.classes[0]).toMatchObject({ studentCount: 2, totalSubjects: 2, outstandingMarks: 4, completedSubjects: 0 });
    const dash2 = await getTeacherDashboard({ schoolId: fx.school.id, userId: t2(), now: DURING });
    expect(dash2.examinations.find((e) => e.examinationId === id)!.classes.map((c) => c.label)).toEqual(["Standard 6B"]);

    // Managers can view read-only but never edit.
    const asManager = await getMarksSheet({ schoolId: fx.school.id, examinationId: id, classId: class6A(), userId: sc(), scope: "manager", now: DURING });
    expect(asManager.access).toMatchObject({ canEdit: false, code: "not_allocated" });

    // After the class is handed over, the old teacher loses access immediately.
    const alloc = (await getMarksSheet({ schoolId: fx.school.id, examinationId: id, classId: class6A(), userId: t1(), scope: "teacher", now: DURING })).access.canEdit;
    expect(alloc).toBe(true);
    const detailRows = await db.query.examinationTeacherAllocationsTable.findFirst({
      where: (a, { and: and_, eq: eq_ }) => and_(eq_(a.examinationId, id), eq_(a.classId, class6A())),
    });
    await changeAllocationTeacher({ schoolId: fx.school.id, examinationId: id, allocationId: detailRows!.id, actorUserId: sc(), teacherUserId: t2() });
    await rejects(save([{ enrollmentId: enr(0), marks: 1, expectedVersion: null }], { exam: id, user: t1() }), "locked", "not_allocated");
    expect(only(await save([{ enrollmentId: enr(0), marks: 1, expectedVersion: null }], { exam: id, user: t2() })).status).toBe("saved");
  });

  it("tracks outstanding marks and completed subjects as marks come in", async () => {
    const id = await openExam();
    await save([{ enrollmentId: enr(0), marks: 10, expectedVersion: null }, { enrollmentId: enr(1), marks: 0, expectedVersion: null }], { exam: id });
    const dash = await getTeacherDashboard({ schoolId: fx.school.id, userId: t1(), now: DURING });
    const cls = dash.examinations.find((e) => e.examinationId === id)!.classes[0]!;
    expect(cls.subjects.find((s) => s.subjectName === "English")).toMatchObject({ entered: 2, expected: 2, outstanding: 0, complete: true });
    expect(cls.subjects.find((s) => s.subjectName === "Mathematics")).toMatchObject({ entered: 0, outstanding: 2, complete: false });
    expect(cls).toMatchObject({ completedSubjects: 1, outstandingMarks: 2, progress: { entered: 2, expected: 4, percent: 50 } });
    expect(dash.notifications.every((n) => n.examinationId !== null)).toBe(true);
  });
});

describe("audit trail", () => {
  it("returns a complete, ordered history for managers", async () => {
    const id = await openExam();
    await save([{ enrollmentId: enr(0), marks: 40, expectedVersion: null }], { exam: id });
    await save([{ enrollmentId: enr(0), marks: 0, expectedVersion: 1 }], { exam: id });
    await save([{ enrollmentId: enr(0), marks: null, expectedVersion: 2 }], { exam: id });
    const trail = await getMarkAuditTrail({ schoolId: fx.school.id, examinationId: id, classId: class6A() });
    const mine = trail.entries.filter((e) => e.studentId === fx.students[0]!.student.id);
    expect(mine.map((e) => [e.action, e.previousMarks, e.newMarks])).toEqual([
      ["cleared", 0, null],
      ["updated", 40, 0],
      ["created", null, 40],
    ]);
    expect(mine[0]).toMatchObject({ changedByName: "Test teacher1", subjectName: "English", studentName: "Student One", maximumMarks: 100 });
    // Another school sees nothing.
    await rejects(getMarkAuditTrail({ schoolId: "00000000-0000-4000-8000-0000000000aa", examinationId: id, classId: class6A() }), "not_found");
  });

  it("is append-only at the database level", async () => {
    const id = await openExam();
    await save([{ enrollmentId: enr(0), marks: 40, expectedVersion: null }], { exam: id });
    const [audit] = await auditFor(id, enr(0));
    const [general] = await db.select().from(auditLogsTable).where(eq(auditLogsTable.targetId, id)).limit(1);
    expect(general).toBeDefined();

    const attempts: Array<[string, unknown[]]> = [
      ["update examination_mark_audits set new_marks = 99 where id = $1", [audit!.id]],
      ["delete from examination_mark_audits where id = $1", [audit!.id]],
      ["update audit_logs set action = 'tampered' where id = $1", [general!.id]],
      ["delete from audit_logs where id = $1", [general!.id]],
      ["truncate table examination_mark_audits", []],
      ["truncate table audit_logs", []],
    ];
    for (const [statement, params] of attempts) {
      await expect(pool.query(statement, params), statement).rejects.toThrow(/append-only/);
    }
    const [still] = await auditFor(id, enr(0));
    expect(still).toMatchObject({ newMarks: "40.00", id: audit!.id });

    // Only the explicit maintenance path can remove them (used for test clean-up).
    await withAuditMaintenance(pool, (client) =>
      client.query("update examination_mark_audits set new_marks = new_marks where id = $1", [audit!.id]),
    );
  });
});
