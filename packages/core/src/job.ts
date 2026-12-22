// Jobs: every action is recorded before it runs and after it returns (BUILD_PROMPT 6.4).
// If the process dies, the job continues from the last recorded step. A step that was
// started but not recorded as done is run again, so every step must be safe to repeat.
// Nothing stored here may contain the words: only ids, counts, codes and masked previews.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export type StepRecord = { state: "started" | "done"; startedAt: string; endedAt?: string; result?: unknown; tries: number };

export type JobState = {
  id: string;
  kind: "quick" | "move";
  datapackId: string;
  createdAt: string;
  /** Keys of the copies the user approved, and a hash of that list. */
  approved: string[];
  approvedHash: string;
  steps: Record<string, StepRecord>;
  /** Free-form, JSON only, never the words. */
  data: Record<string, unknown>;
  finishedAt?: string;
};

export interface JobStore {
  load(id: string): JobState | null;
  save(state: JobState): void;
  /** For stores that write elsewhere (a database): resolves once every save so far is stored. */
  flush?(): Promise<void>;
}

export class MemoryJobStore implements JobStore {
  readonly #jobs = new Map<string, string>();
  load(id: string): JobState | null {
    const s = this.#jobs.get(id);
    return s ? (JSON.parse(s) as JobState) : null;
  }
  save(state: JobState): void {
    this.#jobs.set(state.id, JSON.stringify(state));
  }
  /** Everything stored, as text: for leak tests. */
  dump(): string {
    return [...this.#jobs.values()].join("\n");
  }
}

export class FileJobStore implements JobStore {
  readonly #dir: string;
  constructor(dir: string) {
    this.#dir = dir;
    mkdirSync(dir, { recursive: true });
  }
  load(id: string): JobState | null {
    const p = join(this.#dir, `${id}.json`);
    return existsSync(p) ? (JSON.parse(readFileSync(p, "utf8")) as JobState) : null;
  }
  save(state: JobState): void {
    const p = join(this.#dir, `${state.id}.json`);
    const tmp = `${p}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(state, null, 2));
    renameSync(tmp, p);
  }
}

export const hashList = (keys: string[]): string => createHash("sha256").update(JSON.stringify([...keys].sort())).digest("hex");

export class CrashSimulated extends Error {
  constructor(at: number) {
    super(`simulated crash at record ${at}`);
    this.name = "CrashSimulated";
  }
}

export class ApprovalChanged extends Error {
  constructor() {
    super("The approved list was changed after approval. Nothing was done.");
    this.name = "ApprovalChanged";
  }
}

export class NotApproved extends Error {
  constructor(key: string) {
    super(`Refused: ${key} is not on the approved list.`);
    this.name = "NotApproved";
  }
}

export type Clock = { sleep(ms: number): Promise<void>; now(): number };
export const realClock: Clock = { sleep: (ms) => new Promise((r) => setTimeout(r, ms)), now: () => Date.now() };

export class JobRunner {
  readonly store: JobStore;
  readonly clock: Clock;
  state: JobState;
  /** Test hook: throw CrashSimulated when the record counter reaches this number. */
  crashAt: number | null;
  #records = 0;
  readonly #approved: Set<string>;

  constructor(store: JobStore, state: JobState, clock: Clock = realClock, crashAt: number | null = null) {
    this.store = store;
    this.clock = clock;
    this.state = state;
    this.crashAt = crashAt;
    if (hashList(state.approved) !== state.approvedHash) throw new ApprovalChanged();
    this.#approved = new Set(state.approved);
  }

  static open(store: JobStore, init: Omit<JobState, "steps" | "data" | "createdAt" | "approvedHash">, clock?: Clock, crashAt?: number | null): JobRunner {
    const existing = store.load(init.id);
    const state: JobState = existing ?? {
      ...init, createdAt: new Date(clock?.now() ?? Date.now()).toISOString(), approvedHash: hashList(init.approved), steps: {}, data: {},
    };
    if (existing && hashList(init.approved) !== existing.approvedHash) throw new ApprovalChanged();
    if (!existing) store.save(state);
    return new JobRunner(store, state, clock, crashAt ?? null);
  }

  /** The Remover may act only on approved items. */
  requireApproved(key: string): void {
    if (!this.#approved.has(key)) throw new NotApproved(key);
  }

  #record(): void {
    this.store.save(this.state);
    this.#records++;
    if (this.crashAt !== null && this.#records === this.crashAt) throw new CrashSimulated(this.#records);
  }

  done(key: string): boolean {
    return this.state.steps[key]?.state === "done";
  }

  result<T>(key: string): T | undefined {
    return this.state.steps[key]?.result as T | undefined;
  }

  /** Runs fn once. Recorded before it runs and after it returns. */
  async step<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.state.steps[key];
    if (prev?.state === "done") return prev.result as T;
    const now = () => new Date(this.clock.now()).toISOString();
    this.state.steps[key] = { state: "started", startedAt: now(), tries: (prev?.tries ?? 0) + 1 };
    this.#record();
    await this.store.flush?.(); // the "started" record is stored before the action runs
    const result = await fn();
    this.state.steps[key] = { ...this.state.steps[key]!, state: "done", endedAt: now(), result: result as unknown };
    this.#record();
    await this.store.flush?.();
    return result;
  }

  setData(k: string, v: unknown): void {
    this.state.data[k] = v;
    this.#record();
  }

  finish(): void {
    this.state.finishedAt = new Date(this.clock.now()).toISOString();
    this.store.save(this.state);
  }
}
