// The one tally for the hackathon account, for callers outside the site: the scripts that use
// MEKO_API_KEY, the command line, and the live jobs and moves runners when they use that account.
// Their Meko calls go into the production database (DATABASE_URL in .env.live, or DATABASE_URL in
// the environment, as the re-check workflow sets it), the same tally the site's demo, its jobs and
// the re-checks add to, so the judges' floor counts everything spent.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { PgStore } from "./postgres.ts";
import type { Source } from "./types.ts";

const REPO = join(import.meta.dirname, "..", "..", "..", "..");

/** The production database's address: DATABASE_URL in the environment, else in .env.live. Never printed. */
export function productionUrl(): string | null {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const f = join(REPO, ".env.live");
  return existsSync(f) ? parseEnv(readFileSync(f, "utf8"))["DATABASE_URL"] ?? null : null;
}

let st: Promise<PgStore> | null = null;
const open = (url: string) => (st ??= (async () => { const s = new PgStore(url, { max: 1, exitOnIdle: true }); await s.init(); return s; })());

/** Adds calls to the production tally. Returns false when there is no production database to add to. */
export async function countOnProduction(calls: Record<string, number>, source: Source): Promise<boolean> {
  const url = productionUrl();
  if (!url) return false;
  await (await open(url)).addUsage(calls, source);
  return true;
}

export async function closeProductionCount(): Promise<void> {
  if (st) { const s = await st; st = null; await s.close(); }
}
