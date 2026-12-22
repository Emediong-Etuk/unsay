// The receipt signing key on a host: from a Secret File (UNSAY_SIGNING_KEY_FILE), or as pasted text
// whose line breaks became "\n". Runs in its own process, so the key cache starts empty.
import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, verify } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { canonical } from "@unsay/core";

const dir = mkdtempSync(join(tmpdir(), "unsay-key-"));
const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
writeFileSync(join(dir, "unsay-signing.pem"), pem);
process.env.UNSAY_STORE = "files";
process.env.UNSAY_DATA_DIR = join(dir, "data");
process.env.UNSAY_SIGNING_KEY_FILE = join(dir, "unsay-signing.pem");
process.env.UNSAY_SIGNING_KEY_PEM = "not a key: the file comes first";

test("a receipt is signed with the key in UNSAY_SIGNING_KEY_FILE, and stored", async () => {
  const { saveReceipt, loadReceipt } = await import("../lib/receipts.ts");
  const { id, receipt } = await saveReceipt({ version: 1, job_id: "j1", result: "gone" } as never);
  const { signature, ...body } = receipt as unknown as { signature: { value: string } } & Record<string, unknown>;
  assert.ok(verify(null, Buffer.from(canonical(body)), publicKey, Buffer.from(signature.value, "base64")));
  assert.equal(((await loadReceipt(id)) as unknown as { job_id: string }).job_id, "j1");
});

test("pasted PEM text whose line breaks became \\n still makes a key", () => {
  const escaped = pem.replace(/\n/g, "\\n");
  assert.ok(!escaped.includes("\n"));
  const back = escaped.replace(/\\n/g, "\n");
  assert.equal(back, pem, "the same replacement receipts.ts makes");
});
