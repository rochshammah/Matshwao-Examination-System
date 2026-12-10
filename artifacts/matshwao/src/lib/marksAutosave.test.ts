import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MarksAutosave, SaveFailure, cellKey, type SaveEntry, type SaveFn, type SaveOutcome } from "./marksAutosave";
import { parseMarkText } from "./marksInput";

const SUBJECT = "english";
const MAX = 100;
const E1 = "enr-1";
const E2 = "enr-2";

function setup(save: SaveFn, seed: Array<{ enrollmentId: string; marks: number | null; version: number | null }> = []) {
  const engine = new MarksAutosave({ save, maximumFor: () => MAX, debounceMs: 500, retryMs: 1000, maxRetryMs: 4000 });
  engine.load([E1, E2].map((id) => {
    const found = seed.find((s) => s.enrollmentId === id);
    return { enrollmentId: id, subjectId: SUBJECT, marks: found?.marks ?? null, version: found?.version ?? null };
  }));
  return engine;
}
const key = (id: string) => cellKey(id, SUBJECT);
const savedOutcome = (entry: SaveEntry, version: number): SaveOutcome => ({ enrollmentId: entry.enrollmentId, status: "saved", marks: entry.marks, version });
const echoSave = (): SaveFn & ReturnType<typeof vi.fn> =>
  vi.fn(async (_s: string, entries: SaveEntry[]) => entries.map((e) => savedOutcome(e, (e.expectedVersion ?? 0) + 1)));

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("parseMarkText", () => {
  it("separates blank from zero", () => {
    expect(parseMarkText("", 100)).toEqual({ ok: true, marks: null });
    expect(parseMarkText("   ", 100)).toEqual({ ok: true, marks: null });
    expect(parseMarkText("0", 100)).toEqual({ ok: true, marks: 0 });
    expect(parseMarkText("0.0", 100)).toEqual({ ok: true, marks: 0 });
  });
  it("accepts valid numbers including a decimal comma and the maximum", () => {
    expect(parseMarkText("72,5", 100)).toEqual({ ok: true, marks: 72.5 });
    expect(parseMarkText("100", 100)).toEqual({ ok: true, marks: 100 });
    expect(parseMarkText(".5", 100)).toEqual({ ok: true, marks: 0.5 });
  });
  it("rejects negative, non-numeric, over-precise and over-maximum values", () => {
    expect(parseMarkText("-1", 100)).toMatchObject({ ok: false, message: expect.stringMatching(/negative/) });
    for (const bad of ["abc", "1e3", "5x", "1 2", "+5", "--"]) expect(parseMarkText(bad, 100).ok).toBe(false);
    expect(parseMarkText("1.234", 100)).toMatchObject({ ok: false, message: expect.stringMatching(/two decimal/) });
    expect(parseMarkText("100.01", 100)).toMatchObject({ ok: false, message: expect.stringMatching(/maximum of 100/) });
    expect(parseMarkText("51", 50).ok).toBe(false);
  });
});

describe("autosave", () => {
  it("saves after the debounce and only then reports saved", async () => {
    const save = echoSave();
    const engine = setup(save);
    engine.edit(key(E1), "72");
    expect(engine.get(key(E1))).toMatchObject({ status: "dirty" });
    expect(engine.summary()).toMatchObject({ unsaved: 1, allSaved: false });
    await vi.advanceTimersByTimeAsync(499);
    expect(save).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2);
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith(SUBJECT, [{ enrollmentId: E1, marks: 72, expectedVersion: null }]);
    expect(engine.get(key(E1))).toMatchObject({ status: "saved", server: { marks: 72, version: 1 } });
    expect(engine.summary().allSaved).toBe(true);
  });

  it("shows saving while the request is in flight", async () => {
    let release!: (o: SaveOutcome[]) => void;
    const save: SaveFn = vi.fn(() => new Promise<SaveOutcome[]>((resolve) => { release = resolve; }));
    const engine = setup(save);
    engine.edit(key(E1), "50");
    engine.commit();
    expect(engine.get(key(E1))?.status).toBe("saving");
    expect(engine.summary()).toMatchObject({ saving: 1, allSaved: false });
    release([{ enrollmentId: E1, status: "saved", marks: 50, version: 1 }]);
    await vi.advanceTimersByTimeAsync(0);
    expect(engine.get(key(E1))?.status).toBe("saved");
  });

  it("coalesces rapid typing into one save of the latest text", async () => {
    const save = echoSave();
    const engine = setup(save);
    for (const text of ["7", "72", "72.", "72.5"]) { engine.edit(key(E1), text); await vi.advanceTimersByTimeAsync(100); }
    await vi.advanceTimersByTimeAsync(600);
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0]![1]).toEqual([{ enrollmentId: E1, marks: 72.5, expectedVersion: null }]);
  });

  it("batches several students into one request", async () => {
    const save = echoSave();
    const engine = setup(save);
    engine.edit(key(E1), "10"); engine.edit(key(E2), "0");
    engine.commit();
    await vi.advanceTimersByTimeAsync(0);
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0]![1]).toEqual([
      { enrollmentId: E1, marks: 10, expectedVersion: null },
      { enrollmentId: E2, marks: 0, expectedVersion: null },
    ]);
  });

  it("sends zero as 0 and a cleared mark as null, never mixing them up", async () => {
    const save = echoSave();
    const engine = setup(save, [{ enrollmentId: E1, marks: 40, version: 2 }]);
    engine.edit(key(E1), "");
    engine.edit(key(E2), "0");
    engine.commit();
    await vi.advanceTimersByTimeAsync(0);
    const sent = save.mock.calls[0]![1] as SaveEntry[];
    expect(sent.find((e) => e.enrollmentId === E1)).toEqual({ enrollmentId: E1, marks: null, expectedVersion: 2 });
    expect(sent.find((e) => e.enrollmentId === E2)).toEqual({ enrollmentId: E2, marks: 0, expectedVersion: null });
  });

  it("does not save when the text goes back to the stored value", async () => {
    const save = echoSave();
    const engine = setup(save, [{ enrollmentId: E1, marks: 40, version: 1 }]);
    engine.edit(key(E1), "41");
    engine.edit(key(E1), "40");
    expect(engine.get(key(E1))?.status).toBe("idle");
    await vi.advanceTimersByTimeAsync(2000);
    expect(save).not.toHaveBeenCalled();
    engine.edit(key(E2), "5"); engine.revert(key(E2));
    expect(engine.get(key(E2))).toMatchObject({ text: "", status: "idle" });
  });

  it("queues an edit made while saving and sends it with the new version", async () => {
    const resolvers: Array<(o: SaveOutcome[]) => void> = [];
    const save: SaveFn & ReturnType<typeof vi.fn> = vi.fn(() => new Promise<SaveOutcome[]>((resolve) => { resolvers.push(resolve); }));
    const engine = setup(save);
    engine.edit(key(E1), "10"); engine.commit();
    expect(save).toHaveBeenCalledTimes(1);
    engine.edit(key(E1), "11"); // typed while the first request is in flight
    engine.commit();
    expect(save).toHaveBeenCalledTimes(1); // one in flight per cell
    resolvers[0]!([{ enrollmentId: E1, status: "saved", marks: 10, version: 1 }]);
    await vi.advanceTimersByTimeAsync(0);
    expect(engine.get(key(E1))).toMatchObject({ status: "dirty", text: "11", server: { marks: 10, version: 1 } });
    await vi.advanceTimersByTimeAsync(600);
    expect(save).toHaveBeenCalledTimes(2);
    expect(save.mock.calls[1]![1]).toEqual([{ enrollmentId: E1, marks: 11, expectedVersion: 1 }]);
    resolvers[1]!([{ enrollmentId: E1, status: "saved", marks: 11, version: 2 }]);
    await vi.advanceTimersByTimeAsync(0);
    expect(engine.get(key(E1))).toMatchObject({ status: "saved", server: { marks: 11, version: 2 } });
  });
});

describe("validation and rejection", () => {
  it("never sends invalid marks and explains why", async () => {
    const save = echoSave();
    const engine = setup(save);
    for (const [text, message] of [["-3", /negative/], ["101", /maximum of 100/], ["abc", /number/], ["1.234", /two decimal/]] as const) {
      engine.edit(key(E1), text);
      expect(engine.get(key(E1))).toMatchObject({ status: "invalid", message: expect.stringMatching(message) });
    }
    await vi.advanceTimersByTimeAsync(5000);
    expect(save).not.toHaveBeenCalled();
    expect(engine.summary()).toMatchObject({ invalid: 1, allSaved: false });
    engine.edit(key(E1), "99");
    expect(engine.get(key(E1))?.status).toBe("dirty");
  });

  it("does not show a mark as saved when the backend rejects it", async () => {
    const save: SaveFn = vi.fn(async (_s, entries) => entries.map((e) => ({ enrollmentId: e.enrollmentId, status: "rejected" as const, marks: null, version: null, message: "A mark cannot be more than the maximum of 100." })));
    const engine = setup(save);
    engine.edit(key(E1), "99"); // valid for the client, refused by the server
    engine.commit();
    await vi.advanceTimersByTimeAsync(0);
    expect(engine.get(key(E1))).toMatchObject({ status: "invalid", message: expect.stringMatching(/maximum/), server: { marks: null, version: null } });
    expect(engine.summary().allSaved).toBe(false);
  });

  it("does not treat a missing server confirmation as saved", async () => {
    const engine = setup(vi.fn(async () => []));
    engine.edit(key(E1), "9"); engine.commit();
    await vi.advanceTimersByTimeAsync(0);
    expect(engine.get(key(E1))?.status).toBe("error");
  });
});

describe("conflicts", () => {
  const conflictingSave = () => vi.fn(async (_s: string, entries: SaveEntry[]): Promise<SaveOutcome[]> =>
    entries.map((e) =>
      e.expectedVersion === 1
        ? { enrollmentId: e.enrollmentId, status: "conflict", marks: 45, version: 2, updatedByName: "Ms Kgosi", message: "changed" }
        : savedOutcome(e, (e.expectedVersion ?? 0) + 1)));

  it("warns, keeps the teacher's text, and lets them reload the latest value", async () => {
    const save = conflictingSave();
    const engine = setup(save, [{ enrollmentId: E1, marks: 40, version: 1 }]);
    engine.edit(key(E1), "90"); engine.commit();
    await vi.advanceTimersByTimeAsync(0);
    expect(engine.get(key(E1))).toMatchObject({ status: "conflict", text: "90", conflict: { marks: 45, version: 2, updatedByName: "Ms Kgosi" } });
    expect(engine.summary()).toMatchObject({ conflicts: 1, allSaved: false });
    await vi.advanceTimersByTimeAsync(5000);
    expect(save).toHaveBeenCalledTimes(1); // a conflict is never retried automatically

    engine.resolveConflict(key(E1), "reload");
    expect(engine.get(key(E1))).toMatchObject({ status: "idle", text: "45", server: { marks: 45, version: 2 } });
    expect(engine.summary().allSaved).toBe(true);
  });

  it("can deliberately overwrite on top of the latest version", async () => {
    const save = conflictingSave();
    const engine = setup(save, [{ enrollmentId: E1, marks: 40, version: 1 }]);
    engine.edit(key(E1), "90"); engine.commit();
    await vi.advanceTimersByTimeAsync(0);
    engine.resolveConflict(key(E1), "overwrite");
    await vi.advanceTimersByTimeAsync(0);
    expect(save).toHaveBeenCalledTimes(2);
    expect(save.mock.calls[1]![1]).toEqual([{ enrollmentId: E1, marks: 90, expectedVersion: 2 }]);
    expect(engine.get(key(E1))).toMatchObject({ status: "saved", server: { marks: 90, version: 3 } });
  });

  it("refreshing from the server never clobbers unsaved edits, and keeps the original version", async () => {
    const save = conflictingSave();
    const engine = setup(save, [{ enrollmentId: E1, marks: 40, version: 1 }]);
    engine.edit(key(E1), "90");
    engine.load([{ enrollmentId: E1, subjectId: SUBJECT, marks: 45, version: 2 }, { enrollmentId: E2, subjectId: SUBJECT, marks: 12, version: 1 }]);
    expect(engine.get(key(E1))).toMatchObject({ text: "90", status: "dirty", server: { version: 1 } });
    expect(engine.get(key(E2))).toMatchObject({ text: "12", status: "idle" });
    engine.commit();
    await vi.advanceTimersByTimeAsync(0);
    expect(engine.get(key(E1))?.status).toBe("conflict"); // the stale base is still detected
  });
});

describe("connection problems", () => {
  it("shows failure, never saved, and retries until the connection returns", async () => {
    let online = false;
    const save: SaveFn & ReturnType<typeof vi.fn> = vi.fn(async (_s: string, entries: SaveEntry[]) => {
      if (!online) throw new SaveFailure("network", "offline");
      return entries.map((e) => savedOutcome(e, 1));
    });
    const engine = setup(save);
    engine.edit(key(E1), "65"); engine.commit();
    await vi.advanceTimersByTimeAsync(0);
    expect(engine.get(key(E1))).toMatchObject({ status: "error", message: expect.stringMatching(/Connection lost/) });
    expect(engine.summary()).toMatchObject({ connection: "lost", failed: 1, allSaved: false });

    await vi.advanceTimersByTimeAsync(1000); // retry 1 (fails)
    expect(save).toHaveBeenCalledTimes(2);
    expect(engine.get(key(E1))?.status).toBe("error");
    await vi.advanceTimersByTimeAsync(2000); // backoff doubled (fails)
    expect(save).toHaveBeenCalledTimes(3);

    online = true;
    await vi.advanceTimersByTimeAsync(4000);
    expect(engine.get(key(E1))).toMatchObject({ status: "saved", server: { marks: 65, version: 1 } });
    expect(engine.summary()).toMatchObject({ connection: "online", allSaved: true });
  });

  it("does not send while the browser is offline, and sends on reconnect", async () => {
    const save = echoSave();
    const engine = setup(save);
    engine.setNetworkAvailable(false);
    engine.edit(key(E1), "30"); engine.commit();
    await vi.advanceTimersByTimeAsync(5000);
    expect(save).not.toHaveBeenCalled();
    expect(engine.summary()).toMatchObject({ connection: "offline", unsaved: 1, allSaved: false });
    engine.setNetworkAvailable(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(save).toHaveBeenCalledTimes(1);
    expect(engine.get(key(E1))?.status).toBe("saved");
  });

  it("reports a server error as failed to save and allows a manual retry", async () => {
    let fail = true;
    const save: SaveFn & ReturnType<typeof vi.fn> = vi.fn(async (_s: string, entries: SaveEntry[]) => {
      if (fail) throw new SaveFailure("server", "Failed to save. Please try again.");
      return entries.map((e) => savedOutcome(e, 1));
    });
    const engine = setup(save);
    engine.edit(key(E1), "20"); engine.commit();
    await vi.advanceTimersByTimeAsync(0);
    expect(engine.get(key(E1))).toMatchObject({ status: "error", message: "Failed to save. Please try again." });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(save).toHaveBeenCalledTimes(1); // no silent endless retry for server errors
    fail = false;
    engine.retry();
    await vi.advanceTimersByTimeAsync(0);
    expect(engine.get(key(E1))?.status).toBe("saved");
  });

  it("locks the sheet when the server says mark entry is closed", async () => {
    const save: SaveFn & ReturnType<typeof vi.fn> = vi.fn(async () => { throw new SaveFailure("locked", "Mark entry for this examination is closed.", "closed"); });
    const engine = setup(save);
    engine.edit(key(E1), "20"); engine.commit();
    await vi.advanceTimersByTimeAsync(0);
    expect(engine.summary().locked).toMatchObject({ code: "closed" });
    expect(engine.get(key(E1))).toMatchObject({ status: "error", message: expect.stringMatching(/closed/) });
    expect(engine.edit(key(E2), "5")).toBe(false);
    engine.retry();
    await vi.advanceTimersByTimeAsync(5000);
    expect(save).toHaveBeenCalledTimes(1);
  });
});

describe("settle", () => {
  it("flushes pending edits before the teacher moves to another subject", async () => {
    const save = echoSave();
    const engine = setup(save);
    engine.edit(key(E1), "10"); engine.edit(key(E2), "20");
    const summary = await engine.settle();
    expect(save).toHaveBeenCalledTimes(1);
    expect(summary).toMatchObject({ unsaved: 0, saving: 0, allSaved: true });
  });
});

describe("manual save mode (Save button)", () => {
  it("sends nothing while typing, and everything unsaved when Save is pressed", async () => {
    const save = echoSave();
    const engine = new MarksAutosave({ save, maximumFor: () => MAX, autosave: false });
    engine.load([E1, E2].map((id) => ({ enrollmentId: id, subjectId: SUBJECT, marks: null, version: null })));
    engine.edit(key(E1), "55"); engine.edit(key(E2), "0");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(save).not.toHaveBeenCalled();
    expect(engine.summary()).toMatchObject({ unsaved: 2, allSaved: false });
    engine.commit();
    await vi.advanceTimersByTimeAsync(0);
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0]![1]).toEqual([
      { enrollmentId: E1, marks: 55, expectedVersion: null },
      { enrollmentId: E2, marks: 0, expectedVersion: null },
    ]);
    expect(engine.summary()).toMatchObject({ unsaved: 0, allSaved: true });
  });
  it("keeps an edit typed during a save as unsaved until Save is pressed again", async () => {
    const resolvers: Array<(o: SaveOutcome[]) => void> = [];
    const save: SaveFn = vi.fn(() => new Promise<SaveOutcome[]>((r) => { resolvers.push(r); }));
    const engine = new MarksAutosave({ save, maximumFor: () => MAX, autosave: false });
    engine.load([{ enrollmentId: E1, subjectId: SUBJECT, marks: null, version: null }]);
    engine.edit(key(E1), "10"); engine.commit();
    engine.edit(key(E1), "11");
    resolvers[0]!([{ enrollmentId: E1, status: "saved", marks: 10, version: 1 }]);
    await vi.advanceTimersByTimeAsync(5000);
    expect(save).toHaveBeenCalledTimes(1);
    expect(engine.get(key(E1))).toMatchObject({ status: "dirty", text: "11" });
  });
});
