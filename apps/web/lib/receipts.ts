// Receipts: signed with the key in .keys/ (or UNSAY_SIGNING_KEY_PEM), stored under an
// unguessable id in the site's store (files or Postgres). Private unless the user shares the link.
// (BUILD_PROMPT 6.7 stores them in unsay-log with artifact_put: that waits for the credits.)
import { createPrivateKey, randomBytes } from "node:crypto";
import type { KeyObject } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { signReceipt } from "@unsay/core";
import type { Receipt, SignedReceipt } from "@unsay/core";
import { keyFile } from "./keys.ts";
import { store } from "./store/index.ts";

let cached: KeyObject | null = null;
function signingKey(): KeyObject {
  if (cached) return cached;
  const pem = process.env.UNSAY_SIGNING_KEY_PEM ?? (existsSync(keyFile("unsay-signing.pem")) ? readFileSync(keyFile("unsay-signing.pem"), "utf8") : null);
  if (!pem) throw new Error("No receipt signing key. Run: node scripts/keygen.ts");
  cached = createPrivateKey(pem);
  return cached;
}

export async function saveReceipt(r: Receipt): Promise<{ id: string; receipt: SignedReceipt }> {
  const signed = signReceipt(r, signingKey());
  const id = randomBytes(18).toString("base64url");
  await (await store()).saveReceipt(id, signed);
  return { id, receipt: signed };
}

export async function loadReceipt(id: string): Promise<SignedReceipt | null> {
  if (!/^[A-Za-z0-9_-]{24}$/.test(id)) return null;
  return (await store()).loadReceipt(id);
}
