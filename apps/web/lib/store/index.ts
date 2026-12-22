// Picks the store: Postgres when DATABASE_URL is set (in the environment, or in the repo's .env
// file, from which only DATABASE_URL is read), files under .data/ otherwise. UNSAY_STORE=files
// forces files (the browser tests use it).
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { REPO_ROOT } from "../keys.ts";
import { FileStore } from "./files.ts";
import { PgStore } from "./postgres.ts";
import type { AppStore } from "./types.ts";

export type { AppStore, Cost, Allowance, Floor, Usage } from "./types.ts";

export function databaseUrl(): string | null {
  if (process.env.UNSAY_STORE === "files") return null;
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const f = join(REPO_ROOT, ".env");
  if (!existsSync(f)) return null;
  return parseEnv(readFileSync(f, "utf8"))["DATABASE_URL"] ?? null;
}

const g = globalThis as unknown as { __unsayStore?: Promise<AppStore> };

/** The site's one store, ready to use. */
export function store(): Promise<AppStore> {
  return (g.__unsayStore ??= (async () => {
    const url = databaseUrl();
    // UNSAY_DATA_DIR: a separate folder for test runs, so they never touch the live tally in .data/.
    const s: AppStore = url ? new PgStore(url) : new FileStore(process.env.UNSAY_DATA_DIR ?? join(REPO_ROOT, ".data"));
    await s.init();
    return s;
  })().catch((e) => { delete g.__unsayStore; throw e; }));
}
