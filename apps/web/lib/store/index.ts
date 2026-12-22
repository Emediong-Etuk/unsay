// Picks the store: Postgres when DATABASE_URL is set, files under .data/ otherwise.
// DATABASE_URL comes from the environment, or else from one file in the repo folder: .env, or
// the file UNSAY_ENV_FILE names (for example .env.live, which holds the live database). Only that
// one line of the file is read. UNSAY_STORE=files forces files (the browser tests use it).
// Fake mode never uses a file named by UNSAY_ENV_FILE, so test data cannot reach the live database.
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
  const named = process.env.UNSAY_ENV_FILE;
  if (named && process.env.UNSAY_FAKE_MEKO === "1") throw new Error("Fake mode does not use the database in UNSAY_ENV_FILE.");
  if (named && named !== ".env" && named !== ".env.live") throw new Error("UNSAY_ENV_FILE must be a .env file in the repo folder: .env or .env.live.");
  // Fixed paths, so the build's file tracing stays scoped.
  const f = named === ".env.live" ? join(REPO_ROOT, ".env.live") : join(REPO_ROOT, ".env");
  if (named && !existsSync(f)) throw new Error(`${named} is not in the repo folder.`);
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
