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
  /** Adds Meko calls to the demo's tally. */
  addUsage(calls: Record<string, number>): Promise<void>;
  usage(): Promise<Usage>;
  /**
   * Reserves a demo run's full cost, atomically: only if the allowance left (allowance minus what
   * the tally has used) minus everything already reserved minus this cost stays at or above the
   * floor. Holds across restarts and across servers sharing the database.
   */
  reserve(runId: string, cost: Cost, allowance: Allowance, floor: Floor): Promise<boolean>;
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
