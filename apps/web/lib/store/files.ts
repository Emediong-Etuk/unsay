// Files under one folder (default .data/). For local runs and tests: one server process only,
// so a reservation is atomic because Node runs it without a wait in the middle.
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { JobState, SignedReceipt } from "@unsay/core";
import type { Allowance, AllowanceReading, AppStore, Cost, Floor, Source, Usage } from "./types.ts";
import { RESERVATION_MINUTES, costOf, leftOf } from "./types.ts";

type Reservation = Cost & { runId: string; expiresAt: number };

export class FileStore implements AppStore {
  readonly kind = "files" as const;
  readonly #dir: string;
  readonly #cache = new Map<string, string>();

  constructor(dir: string) {
    this.#dir = dir;
  }

  #path(...p: string[]) { return join(this.#dir, ...p); }
  #read<T>(p: string, d: T): T { return existsSync(p) ? (JSON.parse(readFileSync(p, "utf8")) as T) : d; }
  #write(p: string, v: unknown) {
    mkdirSync(join(p, ".."), { recursive: true });
    const tmp = `${p}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(v, null, 2));
    renameSync(tmp, p);
  }

  async init(): Promise<void> { mkdirSync(this.#dir, { recursive: true }); }

  readonly jobs = {
    load: (id: string): JobState | null => {
      const c = this.#cache.get(id);
      if (c) return JSON.parse(c) as JobState;
      const s = this.#read<JobState | null>(this.#path("jobs", `${id}.json`), null);
      if (s) this.#cache.set(id, JSON.stringify(s));
      return s;
    },
    save: (state: JobState): void => {
      this.#cache.set(state.id, JSON.stringify(state));
      this.#write(this.#path("jobs", `${state.id}.json`), state);
    },
    flush: async (): Promise<void> => {},
  };

  async saveJobPage(id: string, sessionHash: string, page: unknown) { this.#write(this.#path("job-pages", `${id}.json`), { sessionHash, page }); }
  async loadJobPage(id: string) { return this.#read<{ sessionHash: string; page: unknown } | null>(this.#path("job-pages", `${id}.json`), null); }
  async saveReceipt(id: string, r: SignedReceipt) { this.#write(this.#path("receipts", `${id}.json`), r); }
  async loadReceipt(id: string) { return this.#read<SignedReceipt | null>(this.#path("receipts", `${id}.json`), null); }

  // The tally, the usage log and the reading are read and written with no await in between, so
  // calls in one Node process cannot interleave and lose an update.
  #usageNow(): Usage { return this.#read<Usage>(this.#path("demo-usage.json"), { since: new Date().toISOString(), calls: {} }); }
  #log(): { at: string; source: Source; calls: Record<string, number> }[] {
    const f = this.#path("usage-log.jsonl");
    return existsSync(f) ? readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
  }
  async usage(): Promise<Usage> { return this.#usageNow(); }
  async addUsage(calls: Record<string, number>, source: Source = "demo") {
    const kept = Object.fromEntries(Object.entries(calls).filter(([, v]) => v));
    if (!Object.keys(kept).length) return;
    const u = this.#usageNow();
    for (const [k, v] of Object.entries(kept)) u.calls[k] = (u.calls[k] ?? 0) + v;
    mkdirSync(this.#dir, { recursive: true });
    appendFileSync(this.#path("usage-log.jsonl"), JSON.stringify({ at: new Date().toISOString(), source, calls: kept }) + "\n");
    this.#write(this.#path("demo-usage.json"), u);
  }

  async allowance(): Promise<AllowanceReading | null> { return this.#read<AllowanceReading | null>(this.#path("allowance.json"), null); }
  async setAllowance(a: Allowance, readAt: Date): Promise<{ used: Cost; left: Cost }> {
    const calls: Record<string, number> = {};
    for (const e of this.#log()) if (Date.parse(e.at) >= readAt.getTime()) for (const [k, v] of Object.entries(e.calls)) calls[k] = (calls[k] ?? 0) + v;
    const reading: AllowanceReading = { ...a, readAt: readAt.toISOString(), setAt: new Date().toISOString() };
    this.#write(this.#path("allowance.json"), reading);
    this.#write(this.#path("demo-usage.json"), { since: reading.readAt, calls });
    appendFileSync(this.#path("allowance-readings.jsonl"), JSON.stringify({ ...reading, usedSinceRead: calls }) + "\n");
    const used = costOf(calls);
    return { used, left: leftOf(a, used) };
  }

  #reservations(): Reservation[] {
    const now = Date.now();
    return this.#read<Reservation[]>(this.#path("demo-reservations.json"), []).filter((r) => r.expiresAt > now);
  }
  async reserved(): Promise<Cost> {
    return this.#reservations().reduce((a, r) => ({ searches: a.searches + r.searches, kbSearches: a.kbSearches + r.kbSearches, turns: a.turns + r.turns }), { searches: 0, kbSearches: 0, turns: 0 });
  }
  async reserve(runId: string, cost: Cost, fallback: Allowance | null, floor: Floor): Promise<boolean> {
    // No await between reading and writing: one Node process cannot interleave here.
    const allowance = this.#read<AllowanceReading | null>(this.#path("allowance.json"), null) ?? fallback;
    if (!allowance) return false;
    const used = costOf(this.#usageNow().calls);
    const rs = this.#reservations();
    const held = rs.reduce((a, r) => ({ searches: a.searches + r.searches, kbSearches: a.kbSearches + r.kbSearches, turns: a.turns + r.turns }), { searches: 0, kbSearches: 0, turns: 0 });
    const l = leftOf(allowance, used, held);
    const ok = l.searches - cost.searches >= floor.searches && l.kbSearches - cost.kbSearches >= floor.searches && l.turns - cost.turns >= floor.turns;
    if (ok) this.#write(this.#path("demo-reservations.json"), [...rs, { runId, ...cost, expiresAt: Date.now() + RESERVATION_MINUTES * 60_000 }]);
    return ok;
  }
  async release(runId: string) {
    this.#write(this.#path("demo-reservations.json"), this.#reservations().filter((r) => r.runId !== runId));
  }

  // Small values keep the file names the site used before (.data/demo-pool.json, ...).
  #valuePath(key: string) {
    if (!/^[a-z0-9-]{1,60}$/.test(key)) throw new Error("bad value key");
    return this.#path(`${key}.json`);
  }
  async getValue<T>(key: string, fallback: T): Promise<T> { return this.#read<T>(this.#valuePath(key), fallback); }
  async putValue(key: string, value: unknown) { this.#write(this.#valuePath(key), value); }

  async dumpAll(): Promise<string> {
    const out: string[] = [];
    const walk = (d: string) => {
      if (!existsSync(d)) return;
      for (const f of readdirSync(d)) {
        const p = join(d, f);
        if (statSync(p).isDirectory()) walk(p); else out.push(readFileSync(p, "utf8"));
      }
    };
    walk(this.#dir);
    return out.join("\n");
  }
  async close() {}
}
