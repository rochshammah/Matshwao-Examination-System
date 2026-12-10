import { marksToText, parseMarkText } from "./marksInput";

/**
 * Framework-free autosave engine for the marks sheet.
 *
 * Guarantees:
 *  - A cell is only ever shown as "saved" after the server has reported that
 *    exact value as saved (or already stored). A rejection, conflict, network
 *    failure or server error never produces "saved".
 *  - Blank is sent as `null`, zero as `0`; the two are never interchanged.
 *  - Each cell has at most one request in flight; edits made meanwhile are
 *    queued and sent afterwards with the newly returned version.
 *  - Every save carries the version the client last saw, so a change made by
 *    someone else surfaces as a conflict instead of being overwritten.
 *  - Marks entry needs a live connection: while the browser is offline nothing
 *    is sent, and unsaved cells stay clearly marked as unsaved.
 */

export type CellStatus = "idle" | "dirty" | "saving" | "saved" | "invalid" | "error" | "conflict";

export type SaveEntry = { enrollmentId: string; marks: number | null; expectedVersion: number | null };

export type SaveOutcome = {
  enrollmentId: string;
  status: "saved" | "unchanged" | "conflict" | "rejected";
  marks: number | null;
  version: number | null;
  updatedByName?: string | null;
  message?: string | null;
};

export type SaveFailureKind = "network" | "locked" | "server";

/** Thrown by the save function for failures that are not per-entry outcomes. */
export class SaveFailure extends Error {
  constructor(
    readonly kind: SaveFailureKind,
    message: string,
    readonly code?: string,
  ) {
    super(message);
    this.name = "SaveFailure";
  }
}

export type SaveFn = (subjectId: string, entries: SaveEntry[]) => Promise<SaveOutcome[]>;

export type Cell = {
  key: string;
  enrollmentId: string;
  subjectId: string;
  /** What the input currently shows. */
  text: string;
  /** Last value confirmed by the server. */
  server: { marks: number | null; version: number | null };
  status: CellStatus;
  message: string | null;
  conflict: { marks: number | null; version: number; updatedByName: string | null } | null;
};

export type Connection = "online" | "offline" | "lost";

export type Summary = {
  unsaved: number;
  saving: number;
  failed: number;
  invalid: number;
  conflicts: number;
  connection: Connection;
  locked: { code: string; message: string } | null;
  /** True only when nothing is waiting, in flight, failed, rejected or in conflict. */
  allSaved: boolean;
};

type Timers = {
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (id: unknown) => void;
};

export type Options = {
  save: SaveFn;
  maximumFor: (subjectId: string) => number;
  /** When false (the default in the app), nothing is sent until `commit()` is called, e.g. by a Save button. */
  autosave?: boolean;
  debounceMs?: number;
  retryMs?: number;
  maxRetryMs?: number;
  timers?: Timers;
};

export const cellKey = (enrollmentId: string, subjectId: string) => `${enrollmentId}:${subjectId}`;
const MAX_BATCH = 300;

export class MarksAutosave {
  private cells = new Map<string, Cell>();
  private listeners = new Set<() => void>();
  private inflight = new Set<string>();
  private running = new Set<Promise<void>>();
  private flushTimer: unknown = null;
  private retryTimer: unknown = null;
  private retryDelay: number;
  private connection: Connection = "online";
  private locked: Summary["locked"] = null;
  private revision = 0;
  private readonly autosave: boolean;
  private readonly debounceMs: number;
  private readonly retryMs: number;
  private readonly maxRetryMs: number;
  private readonly timers: Timers;

  constructor(private readonly options: Options) {
    this.autosave = options.autosave ?? true;
    this.debounceMs = options.debounceMs ?? 700;
    this.retryMs = options.retryMs ?? 3000;
    this.maxRetryMs = options.maxRetryMs ?? 20000;
    this.retryDelay = this.retryMs;
    this.timers = options.timers ?? {
      setTimeout: (fn, ms) => setTimeout(fn, ms),
      clearTimeout: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
    };
  }

  // ───── store plumbing (works with useSyncExternalStore) ─────
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  getRevision = () => this.revision;
  get(key: string): Cell | undefined {
    return this.cells.get(key);
  }
  private notify() {
    this.revision += 1;
    for (const listener of this.listeners) listener();
  }
  private put(cell: Cell) {
    this.cells.set(cell.key, cell);
  }

  /**
   * Seeds or refreshes cells from the server. Cells the user has touched and
   * not yet saved keep their text and their ORIGINAL version, so that a
   * change made by someone else is still reported as a conflict on save.
   */
  load(seed: Array<{ enrollmentId: string; subjectId: string; marks: number | null; version: number | null }>) {
    for (const item of seed) {
      const key = cellKey(item.enrollmentId, item.subjectId);
      const existing = this.cells.get(key);
      const untouched = !existing || existing.status === "idle" || existing.status === "saved";
      if (untouched) {
        this.put({
          key,
          enrollmentId: item.enrollmentId,
          subjectId: item.subjectId,
          text: marksToText(item.marks),
          server: { marks: item.marks, version: item.version },
          status: existing?.status === "saved" ? "saved" : "idle",
          message: null,
          conflict: null,
        });
      }
    }
    this.notify();
  }

  ensure(enrollmentId: string, subjectId: string): Cell {
    const key = cellKey(enrollmentId, subjectId);
    let cell = this.cells.get(key);
    if (!cell) {
      cell = { key, enrollmentId, subjectId, text: "", server: { marks: null, version: null }, status: "idle", message: null, conflict: null };
      this.put(cell);
    }
    return cell;
  }

  summary(): Summary {
    let unsaved = 0, saving = 0, failed = 0, invalid = 0, conflicts = 0;
    for (const cell of this.cells.values()) {
      if (cell.status === "dirty") unsaved += 1;
      else if (cell.status === "saving") saving += 1;
      else if (cell.status === "error") failed += 1;
      else if (cell.status === "invalid") invalid += 1;
      else if (cell.status === "conflict") conflicts += 1;
    }
    return {
      unsaved, saving, failed, invalid, conflicts,
      connection: this.connection,
      locked: this.locked,
      allSaved: unsaved + saving + failed + invalid + conflicts === 0,
    };
  }

  // ───── user actions ─────
  /** The user changed the text of a cell. Returns false if editing is not possible. */
  edit(key: string, text: string): boolean {
    const cell = this.cells.get(key);
    if (!cell || this.locked) return false;
    const parsed = parseMarkText(text, this.options.maximumFor(cell.subjectId));
    if (!parsed.ok) {
      this.put({ ...cell, text, status: "invalid", message: parsed.message });
      this.notify();
      return true;
    }
    if (parsed.marks === cell.server.marks && cell.status !== "saving") {
      // Back to the stored value: nothing to save.
      this.put({ ...cell, text, status: "idle", message: null, conflict: null });
      this.notify();
      return true;
    }
    this.put({ ...cell, text, status: cell.status === "saving" ? "saving" : "dirty", message: null, conflict: cell.status === "conflict" ? cell.conflict : null });
    // An edit made while saving is queued: re-mark as dirty once the response arrives.
    this.notify();
    if (this.autosave) this.scheduleFlush();
    return true;
  }

  /** Save every unsaved valid cell now (Save button). */
  commit() {
    this.clearFlushTimer();
    void this.flush();
  }

  /** Escape: put the stored value back. */
  revert(key: string) {
    const cell = this.cells.get(key);
    if (!cell || cell.status === "saving") return;
    this.put({ ...cell, text: marksToText(cell.server.marks), status: "idle", message: null, conflict: null });
    this.notify();
  }

  /** Retry cells that failed to save. */
  retry() {
    for (const cell of this.cells.values()) {
      if (cell.status === "error") this.put({ ...cell, status: "dirty", message: null });
    }
    this.notify();
    this.commit();
  }

  /** "Reload the latest value" adopts the server's value; "overwrite" re-sends the teacher's value on top of it. */
  resolveConflict(key: string, choice: "reload" | "overwrite") {
    const cell = this.cells.get(key);
    if (!cell || cell.status !== "conflict" || !cell.conflict) return;
    const latest = cell.conflict;
    if (choice === "reload") {
      this.put({
        ...cell,
        text: marksToText(latest.marks),
        server: { marks: latest.marks, version: latest.version },
        status: "idle",
        message: null,
        conflict: null,
      });
      this.notify();
      return;
    }
    this.put({ ...cell, server: { marks: latest.marks, version: latest.version }, status: "dirty", message: null, conflict: null });
    this.notify();
    this.commit();
  }

  /** Reported by the browser's online/offline events. */
  setNetworkAvailable(available: boolean) {
    if (!available) {
      this.connection = "offline";
      this.clearTimers();
    } else {
      this.connection = "online";
      this.retryDelay = this.retryMs;
      for (const cell of this.cells.values()) {
        if (cell.status === "error" && cell.message === NETWORK_MESSAGE) this.put({ ...cell, status: "dirty", message: null });
      }
      this.commit();
    }
    this.notify();
  }

  /** Resolves once nothing is waiting or in flight (used before switching subject or leaving). */
  async settle(): Promise<Summary> {
    this.clearFlushTimer();
    for (let round = 0; round < 10; round += 1) {
      await this.flush();
      if (this.running.size === 0) break;
      await Promise.all([...this.running]);
      if (![...this.cells.values()].some((cell) => cell.status === "dirty")) break;
    }
    return this.summary();
  }

  dispose() {
    this.clearTimers();
    this.listeners.clear();
  }

  // ───── internals ─────
  private clearFlushTimer() {
    if (this.flushTimer !== null) this.timers.clearTimeout(this.flushTimer);
    this.flushTimer = null;
  }
  private clearTimers() {
    this.clearFlushTimer();
    if (this.retryTimer !== null) this.timers.clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }
  private scheduleFlush() {
    this.clearFlushTimer();
    this.flushTimer = this.timers.setTimeout(() => {
      this.flushTimer = null;
      void this.flush();
    }, this.debounceMs);
  }

  private async flush(): Promise<void> {
    if (this.locked || this.connection === "offline") return;
    const bySubject = new Map<string, Cell[]>();
    for (const cell of this.cells.values()) {
      if (cell.status !== "dirty" || this.inflight.has(cell.key)) continue;
      const list = bySubject.get(cell.subjectId) ?? [];
      list.push(cell);
      bySubject.set(cell.subjectId, list);
    }
    const jobs: Promise<void>[] = [];
    for (const [subjectId, cells] of bySubject) {
      for (let i = 0; i < cells.length; i += MAX_BATCH) {
        jobs.push(this.send(subjectId, cells.slice(i, i + MAX_BATCH)));
      }
    }
    await Promise.all(jobs);
  }

  private send(subjectId: string, batch: Cell[]): Promise<void> {
    const max = this.options.maximumFor(subjectId);
    const sent = new Map<string, { text: string; entry: SaveEntry }>();
    for (const cell of batch) {
      const parsed = parseMarkText(cell.text, max);
      if (!parsed.ok) {
        this.put({ ...cell, status: "invalid", message: parsed.message });
        continue;
      }
      sent.set(cell.key, {
        text: cell.text,
        entry: { enrollmentId: cell.enrollmentId, marks: parsed.marks, expectedVersion: cell.server.version },
      });
      this.inflight.add(cell.key);
      this.put({ ...cell, status: "saving", message: null });
    }
    this.notify();
    if (sent.size === 0) return Promise.resolve();

    const task = (async () => {
      try {
        const outcomes = await this.options.save(subjectId, [...sent.values()].map((item) => item.entry));
        this.applyOutcomes(subjectId, sent, outcomes);
      } catch (error) {
        this.applyFailure(sent, error);
      } finally {
        for (const key of sent.keys()) this.inflight.delete(key);
        this.notify();
      }
    })();
    this.running.add(task);
    void task.finally(() => this.running.delete(task));
    return task;
  }

  private applyOutcomes(subjectId: string, sent: Map<string, { text: string; entry: SaveEntry }>, outcomes: SaveOutcome[]) {
    const max = this.options.maximumFor(subjectId);
    const byEnrollment = new Map(outcomes.map((outcome) => [outcome.enrollmentId, outcome]));
    let requeue = false;
    for (const [key, item] of sent) {
      const cell = this.cells.get(key);
      if (!cell) continue;
      const outcome = byEnrollment.get(item.entry.enrollmentId);
      if (!outcome) {
        // The server did not confirm this entry: it is NOT saved.
        this.put({ ...cell, status: "error", message: "The server did not confirm this mark. Try again." });
        continue;
      }
      if (outcome.status === "saved" || outcome.status === "unchanged") {
        const server = { marks: outcome.marks, version: outcome.version };
        const now = parseMarkText(cell.text, max);
        const stillCurrent = now.ok && now.marks === outcome.marks;
        if (stillCurrent) {
          this.put({ ...cell, server, status: "saved", message: null, conflict: null });
        } else {
          // Typed again while saving: keep the new text and send it next, on top of the new version.
          this.put({ ...cell, server, status: now.ok ? "dirty" : "invalid", message: now.ok ? null : now.message });
          requeue = requeue || now.ok;
        }
      } else if (outcome.status === "conflict") {
        this.put({
          ...cell,
          status: "conflict",
          message: outcome.message ?? "This mark was changed by someone else.",
          conflict: { marks: outcome.marks, version: outcome.version ?? 0, updatedByName: outcome.updatedByName ?? null },
        });
      } else {
        this.put({ ...cell, status: "invalid", message: outcome.message ?? "The server rejected this mark." });
      }
    }
    if (requeue && this.autosave) this.scheduleFlush();
    if (this.connection === "lost") {
      this.connection = "online";
      this.retryDelay = this.retryMs;
    }
  }

  private applyFailure(sent: Map<string, { text: string; entry: SaveEntry }>, error: unknown) {
    const failure = error instanceof SaveFailure ? error : new SaveFailure("server", "The marks could not be saved.");
    if (failure.kind === "locked") {
      this.locked = { code: failure.code ?? "locked", message: failure.message };
    }
    // If the browser already reported being offline, stay "offline" (no automatic retries until it is back).
    if (failure.kind === "network" && this.connection !== "offline") this.connection = "lost";
    const message = failure.kind === "network" ? NETWORK_MESSAGE : failure.message;
    for (const key of sent.keys()) {
      const cell = this.cells.get(key);
      if (cell) this.put({ ...cell, status: "error", message });
    }
    if (failure.kind === "network" && this.connection === "lost") this.scheduleRetry();
  }

  private scheduleRetry() {
    if (this.retryTimer !== null) return;
    const delay = this.retryDelay;
    this.retryDelay = Math.min(this.retryDelay * 2, this.maxRetryMs);
    this.retryTimer = this.timers.setTimeout(() => {
      this.retryTimer = null;
      if (this.connection === "offline") return;
      for (const cell of this.cells.values()) {
        if (cell.status === "error" && cell.message === NETWORK_MESSAGE) this.put({ ...cell, status: "dirty", message: null });
      }
      this.notify();
      void this.flush();
    }, delay);
  }
}

export const NETWORK_MESSAGE = "Connection lost. This mark is not saved yet.";
