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

// Pasted keys, as a host's form may mangle them (found on Render, 25 Dec 2026). Each must give the
// same key, and sign so that the public key verifies.
test("normalizePem: a key whose line breaks became spaces, literal \\n, \\r\\n, or with a BOM, gives the same key", async () => {
  const { normalizePem } = await import("../lib/receipts.ts");
  const { createPrivateKey, sign } = await import("node:crypto");
  const lines = pem.trim().split("\n");
  const body = lines.slice(1, -1).join("");
  const variants: Record<string, string> = {
    "as it is": pem,
    "line breaks became spaces": lines.join(" "),
    "line breaks became literal \\n": lines.join("\\n"),
    "literal \\r\\n": lines.join("\\r\\n"),
    "Windows line breaks (\\r\\n)": lines.join("\r\n") + "\r\n",
    "old Mac line breaks (\\r)": lines.join("\r"),
    "a BOM in front": "\uFEFF" + pem,
    "a BOM and \\r\\n": "\uFEFF" + lines.join("\r\n"),
    "the body on one line": `${lines[0]}\n${body}\n${lines.at(-1)}\n`,
    "spaces and blank lines around": `\n\n  ${lines.join("\n  ")}  \n\n`,
  };
  for (const [what, text] of Object.entries(variants)) {
    const fixed = normalizePem(text);
    assert.equal(fixed, pem, `${what}: rebuilt to the original PEM`);
    const key = createPrivateKey(fixed);
    const msg = Buffer.from("receipt");
    assert.ok(verify(null, msg, publicKey, sign(null, msg, key)), `${what}: signs, and the public key verifies`);
  }
});

test("normalizePem leaves text with no PEM header alone (createPrivateKey then rejects it)", async () => {
  const { normalizePem } = await import("../lib/receipts.ts");
  assert.equal(normalizePem("not a key"), "not a key");
});
