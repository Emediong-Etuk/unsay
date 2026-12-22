// One storage interface for everything the site keeps between requests: job state (with the
// approved list), job pages, receipts, the demo's tally of Meko calls, its reservations, and a
// few small values (the demo's fact pool and recorded run).
// Two backings: files under .data/ (local runs and tests) and Postgres when DATABASE_URL is set.
// Nothing stored here ever holds the exact words: job state holds keys and hashes, job pages hold
// masked previews, receipts hold counts and hashed ids.
import type { JobStore, SignedReceipt } from "@unsay/core";

export type Cost = { searches: number; kbSearches: number; turns: number };
export type Allowance = Cost;
export type Floor = { searches: number; turns: number };
export type Usage = { since: string; calls: Record<string, number> };
/** A reading of the Meko portal: what was left, and when it was read. */
export type AllowanceReading = Allowance & { readAt: string; setAt: string };
/** Who made the calls, for the usage log. */
export type Source = "demo" | "site-job" | "recheck" | "script" | "cli" | "migrated" | "test";

export interface AppStore {
  readonly kind: "files" | "postgres";
  /** Creates tables and loads unfinished jobs. Safe to call more than once. */
  init(): Promise<void>;
  /** For the core job runner. load() is answered from memory (filled by init); save() writes through, flush() waits. */
  readonly jobs: JobStore & { flush(): Promise<void> };
  saveJobPage(id: string, sessionHash: string, page: unknown): Promise<void>;
  loadJobPage(id: string): Promise<{ sessionHash: string; page: unknown } | null>;
  saveReceipt(id: string, receipt: SignedReceipt): Promise<void>;
  loadReceipt(id: string): Promise<SignedReceipt | null>;
  /**
   * Adds Meko calls made with the hackathon account to the one tally, and to the usage log
   * with the time and who made them.
   */
  addUsage(calls: Record<string, number>, source?: Source): Promise<void>;
  usage(): Promise<Usage>;
  /**
   * Reserves a demo run's full cost, atomically: only if the allowance left (allowance minus what
   * the tally has used) minus everything already reserved minus this cost stays at or above the
   * floor. Holds across restarts and across servers sharing the database.
   */
  reserve(runId: string, cost: Cost, fallback: Allowance | null, floor: Floor): Promise<boolean>;
  /** The stored portal reading, if one was set. The reservation uses it before any fallback. */
  allowance(): Promise<AllowanceReading | null>;
  /**
   * Stores a portal reading. From then on the tally counts from readAt: it is rebuilt from the
   * usage log for calls made at or after readAt, so calls made after the portal was read but
   * before this ran still count. Returns what that leaves.
   */
  setAllowance(a: Allowance, readAt: Date): Promise<{ used: Cost; left: Cost }>;
  /** Ends a run's reservation (and any that expired after 30 minutes). */
  release(runId: string): Promise<void>;
  /** What is reserved now, by runs not finished and not expired. */
  reserved(): Promise<Cost>;
  getValue<T>(key: string, fallback: T): Promise<T>;
  putValue(key: string, value: unknown): Promise<void>;
  /** Every stored row or file, as text: for leak tests. */
  dumpAll(): Promise<string>;
  close(): Promise<void>;
}

export const RESERVATION_MINUTES = 30;

/** Which Meko tools count against which allowance. context_search is counted as a search, to be safe. */
export const SEARCH_TOOLS = ["context_search", "memory_search"];
export const KB_TOOLS = ["knowledgebase_search"];
export const TURN_TOOLS = ["conversation_add_message"];
export function costOf(calls: Record<string, number>): Cost {
  const sum = (ts: string[]) => ts.reduce((n, t) => n + (calls[t] ?? 0), 0);
  return { searches: sum(SEARCH_TOOLS), kbSearches: sum(KB_TOOLS), turns: sum(TURN_TOOLS) };
}
export const leftOf = (a: Allowance, used: Cost, held: Cost = { searches: 0, kbSearches: 0, turns: 0 }): Cost => ({
  searches: a.searches - used.searches - held.searches,
  kbSearches: a.kbSearches - used.kbSearches - held.kbSearches,
  turns: a.turns - used.turns - held.turns,
});
