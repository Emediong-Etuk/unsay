// A signing key that can't be read (found on Render, 25 Dec 2026: the Secret File held a key that
// would not decode, and step 3 removed both copies before failing to sign its receipt). Now the
// key is checked first: the demo says it is off, step 3 stops before the Finder, and a scan's
// approve refuses, all with a plain line. Runs in its own process, so the key cache starts empty.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "unsay-badkey-"));
// Built from pieces, so the pre-publish scan does not read it as a committed key.
const [B, E] = ["-----BEGIN", "-----END"].map((x) => `${x} PRIVATE KEY-----`);
writeFileSync(join(dir, "unsay-signing.pem"), `${B}\nbm90IGEga2V5IGF0IGFsbA==\n${E}\n`); // "not a key at all"
process.env.UNSAY_STORE = "files";
process.env.UNSAY_DATA_DIR = join(dir, "data");
process.env.UNSAY_SIGNING_KEY_FILE = join(dir, "unsay-signing.pem");
process.env.UNSAY_FAKE_MEKO = "1";

const quiet = () => { const real = console.error; const logged: string[] = []; console.error = (...a: unknown[]) => { logged.push(a.join(" ")); }; return { logged, restore: () => { console.error = real; } }; };

test("signingKeyProblem: a plain reason, with the decoder's detail only in the server log", async () => {
  const q = quiet();
  try {
    const { signingKeyProblem, KEY_PROBLEM } = await import("../lib/receipts.ts");
    assert.equal(signingKeyProblem(), KEY_PROBLEM);
    assert.doesNotMatch(KEY_PROBLEM, /DECODER|error:|\/etc\//);
    assert.equal(q.logged.length, 1);
    assert.match(q.logged[0]!, /signing key/);
    assert.doesNotMatch(q.logged[0]!, /bm90IGEga2V5/, "the key text is never logged");
  } finally { q.restore(); }
});

test("the demo's status is off, with a plain reason, when the key can't be read", async () => {
  const q = quiet();
  try {
    const { status } = await import("../lib/demo.ts");
    const st = await status();
    assert.equal(st.live, false);
    assert.equal(st.reason, "The live demo is off: receipts can't be signed on this server right now, so nothing will be removed.");
  } finally { q.restore(); }
});

test("step 3 stops before the Finder: no Meko client is made, nothing is removed", async () => {
  const q = quiet();
  try {
    const g = globalThis as unknown as { __unsayFakePool?: unknown[]; __unsayFake?: unknown };
    g.__unsayFakePool = [{ id: "f1", label: "side gate code at the Dunmore depot", question: "What is the side gate code at the Dunmore depot?", value: "ABC-DEFG", seed: "s", conversationId: "c1", state: "in_use", at: new Date().toISOString() }];
    const { step3 } = await import("../lib/demo.ts");
    const run = { id: "r1", visitor: "v", factId: "f1", label: "x", question: "y", createdAt: new Date().toISOString(), calls: {} } as never as Parameters<typeof step3>[0];
    await step3(run);
    assert.equal(run.step3?.state, "failed");
    assert.equal(run.step3?.error, "Receipts can't be signed on this server right now, so nothing will be removed.");
    assert.equal(run.step3?.places.length, 0, "the Finder never ran");
    assert.equal(g.__unsayFake, undefined, "no Meko client (fake world) was made");
  } finally { q.restore(); }
});

test("a scan's approve refuses before the job starts", async () => {
  const q = quiet();
  try {
    const { approve } = await import("../lib/jobs.ts");
    const { PublicError } = await import("../lib/public-error.ts");
    const j = { id: "j1", state: "scanned", matcher: {}, clients: {}, inv: {}, copies: [{ key: "k1" }], route: { route: "quick" } } as never as Parameters<typeof approve>[0];
    await assert.rejects(approve(j, ["k1"]), (e: unknown) => e instanceof PublicError && /can't be signed/.test((e as Error).message));
    assert.equal((j as { state: string }).state, "scanned", "the job did not start");
  } finally { q.restore(); }
});
