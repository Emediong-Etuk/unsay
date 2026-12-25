// Receipts: signed with the key in .keys/ (or UNSAY_SIGNING_KEY_PEM), stored under an
// unguessable id in the site's store (files or Postgres). Private unless the user shares the link.
// (BUILD_PROMPT 6.7 stores them in unsay-log with artifact_put: that waits for the credits.)
import { createPrivateKey, randomBytes, sign } from "node:crypto";
import type { KeyObject } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { signReceipt } from "@unsay/core";
import type { Receipt, SignedReceipt } from "@unsay/core";
import { keyFile } from "./keys.ts";
import { store } from "./store/index.ts";

/**
 * A PEM key rebuilt from pasted text: a BOM, \r, line breaks that became spaces or a literal "\n",
 * or a body on one line all give the same key. The header, the base64 body (in 64-character lines)
 * and the footer are rebuilt from what is there. Text with no PEM header is returned as it is.
 * (Found on the hosted site, 25 Dec 2026: the Secret File held a key that would not decode.)
 */
export function normalizePem(text: string): string {
  const t = text.replace(/^\uFEFF/, "").replace(/\\r\\n|\\n|\\r/g, "\n").replace(/\r\n?/g, "\n");
  const m = /-----BEGIN ([A-Z0-9 ]+)-----([\s\S]*?)-----END \1-----/.exec(t);
  if (!m) return t;
  const body = m[2]!.replace(/\s+/g, "");
  return `-----BEGIN ${m[1]}-----\n${body.match(/.{1,64}/g)?.join("\n") ?? ""}\n-----END ${m[1]}-----\n`;
}

let cached: KeyObject | null = null;
/** The receipt signing key. Throws if it is missing or cannot be read. Only a good key is cached. */
export function signingKey(): KeyObject {
  if (cached) return cached;
  // In order: a file named by UNSAY_SIGNING_KEY_FILE (on Render, a Secret File under /etc/secrets/),
  // the PEM text in UNSAY_SIGNING_KEY_PEM, then .keys/unsay-signing.pem.
  const file = process.env.UNSAY_SIGNING_KEY_FILE;
  const pem = (file && existsSync(file) ? readFileSync(file, "utf8") : null)
    ?? process.env.UNSAY_SIGNING_KEY_PEM
    ?? (existsSync(keyFile("unsay-signing.pem")) ? readFileSync(keyFile("unsay-signing.pem"), "utf8") : null);
  if (file && !existsSync(file)) throw new Error("UNSAY_SIGNING_KEY_FILE names a file that is not there.");
  if (!pem) throw new Error("No receipt signing key. Run: node scripts/keygen.ts");
  const key = createPrivateKey(normalizePem(pem));
  if (key.asymmetricKeyType !== "ed25519") throw new Error(`The receipt signing key is ${key.asymmetricKeyType}, not ed25519.`);
  sign(null, Buffer.from("unsay key check"), key); // it can sign
  cached = key;
  return cached;
}

/** Visitors see this when receipts cannot be signed. */
export const KEY_PROBLEM = "Receipts can't be signed on this server right now, so nothing will be removed.";
let lastLogged = "";
/**
 * Null when the signing key loads and signs; otherwise the plain reason. Checked before anything
 * is removed, so a run never removes copies and then fails to sign its receipt. The detail goes to
 * the server log (once per distinct error), never the key.
 */
export function signingKeyProblem(): string | null {
  try { signingKey(); return null; } catch (e) {
    const detail = e instanceof Error ? e.message : String(e);
    if (detail !== lastLogged) { lastLogged = detail; console.error(`[unsay] signing key: ${detail}`); }
    return KEY_PROBLEM;
  }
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
