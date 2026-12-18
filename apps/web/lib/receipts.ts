// Receipts: signed with the key in .keys/ (or UNSAY_SIGNING_KEY_PEM), stored under an
// unguessable id in .data/receipts/. Private unless the user shares the link.
// (BUILD_PROMPT 6.7 stores them in unsay-log with artifact_put: that waits for the credits.)
import { createPrivateKey, randomBytes } from "node:crypto";
import type { KeyObject } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { signReceipt } from "@unsay/core";
import type { Receipt, SignedReceipt } from "@unsay/core";
import { keyFile, REPO_ROOT } from "./keys.ts";

const DIR = join(REPO_ROOT, ".data", "receipts");

let cached: KeyObject | null = null;
function signingKey(): KeyObject {
  if (cached) return cached;
  const pem = process.env.UNSAY_SIGNING_KEY_PEM ?? (existsSync(keyFile("unsay-signing.pem")) ? readFileSync(keyFile("unsay-signing.pem"), "utf8") : null);
  if (!pem) throw new Error("No receipt signing key. Run: node scripts/keygen.ts");
  cached = createPrivateKey(pem);
  return cached;
}

export function saveReceipt(r: Receipt): { id: string; receipt: SignedReceipt } {
  const signed = signReceipt(r, signingKey());
  const id = randomBytes(18).toString("base64url");
  mkdirSync(DIR, { recursive: true });
  writeFileSync(join(DIR, `${id}.json`), JSON.stringify(signed, null, 2));
  return { id, receipt: signed };
}

export function loadReceipt(id: string): SignedReceipt | null {
  if (!/^[A-Za-z0-9_-]{24}$/.test(id)) return null;
  const p = join(DIR, `${id}.json`);
  return existsSync(p) ? (JSON.parse(readFileSync(p, "utf8")) as SignedReceipt) : null;
}
