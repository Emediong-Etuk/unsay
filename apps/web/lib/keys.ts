// Local secrets for the web app, kept in the repo's git-ignored .keys/ folder. Never printed.
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const REPO_ROOT = join(process.cwd(), "..", "..");
const DIR = join(REPO_ROOT, ".keys");

export function keyFile(name: string): string {
  return join(DIR, name);
}

/** A random secret, created on first use and kept in .keys/, unless the environment sets it. */
export function localSecret(name: string, envVar: string): Buffer {
  const fromEnv = process.env[envVar];
  if (fromEnv) return Buffer.from(fromEnv, "base64");
  const p = keyFile(name);
  if (!existsSync(p)) {
    mkdirSync(DIR, { recursive: true });
    writeFileSync(p, randomBytes(32).toString("base64"), { mode: 0o600 });
  }
  return Buffer.from(readFileSync(p, "utf8").trim(), "base64");
}

export function readJson<T>(name: string): T | null {
  const p = keyFile(name);
  return existsSync(p) ? (JSON.parse(readFileSync(p, "utf8")) as T) : null;
}

export function writeJson(name: string, v: unknown): void {
  mkdirSync(DIR, { recursive: true });
  writeFileSync(keyFile(name), JSON.stringify(v, null, 2), { mode: 0o600 });
}
