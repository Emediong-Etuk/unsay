import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { find } from "../src/finder.ts";
import { check, decide } from "../src/checker.ts";
import type { CheckReport, StoreResult } from "../src/checker.ts";
import { checkerHelpers } from "../src/checker-helpers.ts";
import { quickRoute } from "../src/remover.ts";
import { JobRunner, MemoryJobStore } from "../src/job.ts";
import { Matcher } from "../src/matcher.ts";
import {
  buildReceipt, signReceipt, verifyReceipt, newKeyPair, publicKeyFile, receiptHash, canonical, LIMITS_TEXT,
} from "../src/receipt.ts";
import type { SignedReceipt } from "../src/receipt.ts";
import { world, datapack, plant, val, has, VALUE, LABEL, WRITER } from "./helpers.ts";

const VERIFY = join(import.meta.dirname, "..", "..", "..", "scripts", "verify.mjs");
const keys = newKeyPair();
const dir = mkdtempSync(join(tmpdir(), "unsay-receipt-"));
const keyPath = join(dir, "key.json");
writeFileSync(keyPath, JSON.stringify(publicKeyFile(keys.publicKey)));

function runVerify(...files: string[]): { code: number; out: string } {
  try {
    return { code: 0, out: execFileSync(process.execPath, [VERIFY, "--key", keyPath, ...files], { encoding: "utf8" }) };
  } catch (e) {
    const x = e as { status: number; stdout: string };
    return { code: x.status, out: x.stdout };
  }
}
const save = (name: string, r: unknown) => { const p = join(dir, name); writeFileSync(p, JSON.stringify(r, null, 2)); return p; };

async function realJob() {
  const w0 = world();
  await datapack(w0.w, "other", true);
  const dp = await datapack(w0.w, "pack", true);
  const f = await plant(w0.w, dp, "a");
  w0.fake.advance(12_000);
  val(await w0.w.memoryAdd(dp, WRITER, "Bike shed key is under the blue pot by the back fence"));
  const m = new Matcher(VALUE);
  const inv = await find(w0.r, { datapackId: dp, label: LABEL, matcher: m, myUserId: w0.owner.userId });
  const startedAt = new Date(w0.fake.now).toISOString();
  const run = JobRunner.open(new MemoryJobStore(), { id: "job-r", kind: "quick", datapackId: dp, approved: inv.copies.map((c) => c.key) }, w0.clock);
  const out = await quickRoute(w0.w, run, inv, m, { seedFor: () => f.seed });
  const report = await check(w0.r, { datapackId: dp, label: LABEL, matcher: m, myUserId: w0.owner.userId, helpers: checkerHelpers(w0.w, w0.clock), now: () => w0.fake.now });
  const counts: Record<string, number> = {};
  for (const c of inv.copies) counts[c.store] = (counts[c.store] ?? 0) + 1;
  const at = new Date(w0.fake.now).toISOString();
  return { w0, dp, inv, out, report, counts, startedAt, at, ids: [dp, ...inv.copies.map((c) => c.id)] };
}

test("a real job's receipt: signed, verifies in core and in verify.mjs, holds no words and no raw ids", async () => {
  const j = await realJob();
  assert.equal(j.report.overall, "gone");
  const receipt = signReceipt(buildReceipt({
    jobId: "job-r", route: "clean_in_place", startedAt: j.startedAt, endedAt: j.at, datapackId: j.dp, countsBefore: j.counts,
    actions: j.out.map((o) => ({ key: o.key, store: o.store, tool: o.action, result: o.outcome, at: j.at })), report: j.report,
  }), keys.privateKey);
  const v = verifyReceipt(receipt, keys.publicKey);
  assert.deepEqual(v, { signature: true, resultsFollow: true, link: null, problems: [] });
  const text = JSON.stringify(receipt);
  assert.equal(has(text), false, "no words");
  for (const id of j.ids) assert.equal(text.includes(id), false, `raw id ${id}`);
  assert.equal(receipt.label, null);
  assert.equal(receipt.questions, null);
  assert.equal(receipt.limits, LIMITS_TEXT);
  assert.deepEqual(Object.keys(receipt).slice(0, 4), ["version", "kind", "job_id", "route"], "fixed key order");
  const r = runVerify(save("real.json", receipt));
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /OK .*result: Gone/s);
});

test("label and questions appear only when the user allows the label", async () => {
  const j = await realJob();
  const receipt = buildReceipt({ jobId: "j", route: "clean_in_place", startedAt: j.startedAt, endedAt: j.at, datapackId: j.dp, countsBefore: {}, actions: [], report: j.report, label: LABEL });
  assert.equal(receipt.label, LABEL);
  assert.equal(receipt.questions?.length, 3);
  assert.equal(has(JSON.stringify(receipt)), false);
});

function fakeReport(results: { store: "memory" | "conversation"; found?: Partial<CheckReport["stores"][number]["found"]>; control?: boolean }[]): CheckReport {
  const stores = results.map((x) => {
    const s = {
      store: x.store, listing: { complete: true as boolean | null, read: 3, total: 3 }, control: { kind: "existing memory", found: x.control ?? true }, questions: 3,
      found: { bySearch: 0, live: 0, storedOnly: 0, teammateOnly: 0, ...x.found }, where: [] as string[], errors: [] as string[], result: "gone" as StoreResult,
    };
    s.result = decide(s);
    return s;
  });
  return { datapackId: "dp-1", at: "2026-12-18T17:00:00.000Z", stores, overall: "gone", passed: true, questionTexts: [], questionSource: "templates" };
}
const build = (report: CheckReport, previous: SignedReceipt | null = null) =>
  signReceipt(buildReceipt({ jobId: "j1", route: "move", startedAt: "2026-12-18T16:00:00.000Z", endedAt: "2026-12-18T16:30:00.000Z", datapackId: "dp-1", oldDatapackId: "dp-0", countsBefore: { memory: 1 }, actions: [], report, oldDatapackRefused: true, previous }), keys.privateKey);

test("tampering is caught: changed field, changed result, wrong key", () => {
  const good = build(fakeReport([{ store: "memory" }, { store: "conversation" }]));
  const edited = { ...good, ended_at: "2026-12-18T16:31:00.000Z" };
  assert.equal(verifyReceipt(edited, keys.publicKey).signature, false);
  assert.equal(runVerify(save("edited.json", edited)).code, 1);

  // A result that does not follow from the checks, even when properly signed.
  const lie = buildReceipt({ jobId: "j1", route: "move", startedAt: "a", endedAt: "b", datapackId: "dp-1", countsBefore: {}, actions: [], report: fakeReport([{ store: "memory", control: false }]) });
  lie.checks[0]!.result = "gone";
  lie.result = "gone";
  const signedLie = signReceipt(lie, keys.privateKey);
  assert.equal(verifyReceipt(signedLie, keys.publicKey).resultsFollow, false);
  const r = runVerify(save("lie.json", signedLie));
  assert.equal(r.code, 1);
  assert.match(r.out, /recorded checks give "Can't tell"/);

  const other = newKeyPair();
  assert.equal(verifyReceipt(good, other.publicKey).signature, false);
});

test("re-checks link by hash; words coming back gives 'It came back'; a broken chain is caught", () => {
  const first = build(fakeReport([{ store: "memory" }, { store: "conversation" }]));
  const second = build(fakeReport([{ store: "memory" }, { store: "conversation" }]), first);
  const third = build(fakeReport([{ store: "memory", found: { bySearch: 1 } }, { store: "conversation" }]), second);
  assert.equal(second.kind, "recheck");
  assert.equal(second.previous, receiptHash(first));
  assert.equal(third.result, "came_back");
  assert.equal(verifyReceipt(third, keys.publicKey, second).link, true);
  assert.equal(verifyReceipt(third, keys.publicKey, first).link, false);
  const ok = runVerify(save("c1.json", first), save("c2.json", second), save("c3.json", third));
  assert.equal(ok.code, 0, ok.out);
  assert.match(ok.out, /It came back/);
  const broken = runVerify(save("b1.json", first), save("b3.json", third));
  assert.equal(broken.code, 1);
  assert.match(broken.out, /hash does not match/);
});

test("verify.mjs and core agree on every row of the result table", () => {
  const checks = [];
  for (const complete of [true, false, null]) for (const control of [true, false]) for (const bySearch of [0, 1]) for (const live of [0, 1, 2])
    for (const teammateOnly of [0, 1]) for (const storedOnly of [0, 1]) {
      if (teammateOnly > live) continue;
      const c = { listing: { complete, read: 1, total: 1 }, control: { kind: "x", found: control }, found: { bySearch, live, storedOnly, teammateOnly } };
      checks.push({ store: "memory", listing: c.listing, control: c.control, questions_asked: 3,
        found: { by_search: bySearch, live, stored_only: storedOnly, teammate_only: teammateOnly }, remains_at: [], result: decide(c) });
    }
  const body = buildReceipt({ jobId: "table", route: "move", startedAt: "a", endedAt: "b", datapackId: "d", countsBefore: {}, actions: [], report: fakeReport([]) });
  body.checks = checks as typeof body.checks;
  body.result = "still_there";
  const r = runVerify(save("table.json", signReceipt(body, keys.privateKey)));
  assert.equal(r.code, 0, r.out);
  assert.equal(checks.length, 120);
});

test("canonical JSON ignores key order", () => {
  assert.equal(canonical({ b: 1, a: [{ d: 2, c: null }] }), canonical({ a: [{ c: null, d: 2 }], b: 1 }));
});
