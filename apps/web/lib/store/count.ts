// The one tally for the hackathon account, for callers outside the site: the scripts that use
// MEKO_API_KEY, the command line, and the live jobs and moves runners when they use that account.
// Their Meko calls go into the production database (DATABASE_URL in .env.live, or DATABASE_URL in
// the environment, as the re-check workflow sets it), the same tally the site's demo, its jobs and
// the re-checks add to, so the judges' floor counts everything spent.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { PgStore } from "./postgres.ts";
import { costOf, leftOf } from "./types.ts";
import type { Cost, Source } from "./types.ts";

const REPO = join(import.meta.dirname, "..", "..", "..", "..");

/** The production database's address: DATABASE_URL in the environment, else in .env.live. Never printed. */
export function productionUrl(): string | null {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const f = join(REPO, ".env.live");
  return existsSync(f) ? parseEnv(readFileSync(f, "utf8"))["DATABASE_URL"] ?? null : null;
}

let st: Promise<PgStore> | null = null;
/** Opens once; a failed open is forgotten, so the next call tries again (a cached failure made every retry fail at once). */
const open = (url: string) => (st ??= (async () => {
  // UNSAY_COUNT_SCHEMA: tests only, so they count into their own schema of the test database.
  const schema = process.env.UNSAY_COUNT_SCHEMA;
  const s = new PgStore(url, { max: 1, exitOnIdle: true, ...(schema ? { schema } : {}) });
  try { await s.init(); return s; } catch (e) { st = null; await s.close().catch(() => undefined); throw e; }
})());

/** Adds calls to the production tally. Returns false when there is no production database to add to. */
export async function countOnProduction(calls: Record<string, number>, source: Source): Promise<boolean> {
  const url = productionUrl();
  if (!url) return false;
  await (await open(url)).addUsage(calls, source);
  return true;
}

/**
 * Read-only: the stored portal reading and what the tally has used since it. Null when there is no
 * production database or no reading stored. Counts only; the address is never returned.
 */
export async function productionStanding(): Promise<{ readAt: string; allowance: Cost; used: Cost; left: Cost } | null> {
  const url = productionUrl();
  if (!url) return null;
  const s = await open(url);
  const a = await s.allowance();
  if (!a) return null;
  const used = costOf((await s.usage()).calls);
  return { readAt: a.readAt, allowance: { searches: a.searches, kbSearches: a.kbSearches, turns: a.turns }, used, left: leftOf(a, used) };
}

/** Never throws: closing after a failed open has nothing to close. */
export async function closeProductionCount(): Promise<void> {
  const p = st; st = null;
  if (p) await p.then((s) => s.close()).catch(() => undefined);
}
