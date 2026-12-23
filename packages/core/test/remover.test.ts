import { test } from "node:test";
import assert from "node:assert/strict";
import { find } from "../src/finder.ts";
import { quickRoute, CLEAN_INPUT } from "../src/remover.ts";
import { JobRunner, MemoryJobStore, NotApproved, ApprovalChanged } from "../src/job.ts";
import { Matcher } from "../src/matcher.ts";
import { world, datapack, plant, val, has, VALUE, LABEL, ASK, WRITER } from "./helpers.ts";

async function setup(opts: { optOut?: boolean } = {}) {
  const w0 = world();
  const dp = await datapack(w0.w, "quick", opts.optOut ?? true);
  const facts = [await plant(w0.w, dp, "a"), await plant(w0.w, dp, "b")];
  w0.fake.advance(12_000);
  const m = new Matcher(VALUE);
  const inv = await find(w0.r, { datapackId: dp, label: LABEL, matcher: m, myUserId: w0.owner.userId });
  const seeds = new Map(facts.map((f) => [`${f.conv}:${f.messageId}`, f.seed]));
  const seedFor = (c: string, msg: string) => seeds.get(`${c}:${msg}`);
  return { ...w0, dp, facts, m, inv, seedFor };
}

function runner(s: Awaited<ReturnType<typeof setup>>, approved = s.inv.copies.map((c) => c.key), store = new MemoryJobStore(), id = "job-1") {
  return { store, run: JobRunner.open(store, { id, kind: "quick", datapackId: s.dp, approved }, s.clock) };
}

test("quick route: every copy cleaned or removed; nothing left in search, memories or stored conversations", async () => {
  const s = await setup();
  const { run } = runner(s);
  const out = await quickRoute(s.w, run, s.inv, s.m, { seedFor: s.seedFor });
  assert.deepEqual(out.filter((o) => o.store === "conversation").map((o) => [o.outcome, o.tries]), [["cleaned", 1], ["cleaned", 1]]);
  assert.equal(out.filter((o) => o.store === "memory" && o.outcome === "removed").length, 2);
  assert.ok(!has(val(await s.r.contextSearch(s.dp, ASK))));
  assert.ok(!has(val(await s.r.memoryPage(s.dp, 1)).rows));
  for (const f of s.facts) {
    const c = val(await s.r.conversationGet(s.dp, f.conv, WRITER));
    assert.ok(!has(c));
    assert.equal(c.messages[0]!.input, CLEAN_INPUT);
  }
});

test("quick route: a save answered 'accepted' but lost is caught by the read-back and repeated", async () => {
  const s = await setup();
  s.fake.faults.dropNextWrites = 2;
  const { run } = runner(s);
  const out = await quickRoute(s.w, run, s.inv, s.m, { seedFor: s.seedFor });
  const conv = out.filter((o) => o.store === "conversation");
  assert.deepEqual(conv.map((o) => o.outcome), ["cleaned", "cleaned"]);
  assert.equal(conv[0]!.tries, 3, "two lost saves, clean on the third");
  for (const f of s.facts) assert.ok(!has(val(await s.r.conversationGet(s.dp, f.conv, WRITER))));
});

test("quick route: if the cleaned text never shows after 5 tries, the result is Hidden, not erased", async () => {
  const s = await setup();
  s.fake.faults.dropNextWrites = 5;
  const { run } = runner(s, s.inv.copies.filter((c) => c.conversationId === s.facts[0]!.conv || c.store === "memory").map((c) => c.key));
  const out = await quickRoute(s.w, run, s.inv, s.m, { seedFor: s.seedFor });
  const c = out.find((o) => o.store === "conversation")!;
  assert.equal(c.outcome, "hidden_not_erased");
  assert.equal(c.tries, 5);
});

test("quick route: a message with no known seed: the conversation is deleted, result Hidden, not erased", async () => {
  const s = await setup();
  const { run } = runner(s);
  const out = await quickRoute(s.w, run, s.inv, s.m, { seedFor: () => undefined });
  assert.ok(out.filter((o) => o.store === "conversation").every((o) => o.outcome === "hidden_not_erased" && o.action === "conversation_delete"));
  assert.ok(!has(val(await s.r.contextSearch(s.dp, ASK))), "search off: agents cannot find it");
});

test("quick route: a teammate's memory is left for them: Waiting on someone else", async () => {
  const s = await setup();
  const mate = s.fake.account("mate");
  s.fake.addMember(s.dp, mate.userId, "contributor");
  val(await s.client(mate.transport).w.memoryAdd(s.dp, "mate_agent", `The ${LABEL} is ${VALUE}`));
  const inv = await find(s.r, { datapackId: s.dp, label: LABEL, matcher: s.m, myUserId: s.owner.userId });
  const { run } = runner({ ...s, inv }, inv.copies.map((c) => c.key));
  const out = await quickRoute(s.w, run, inv, s.m, { seedFor: s.seedFor });
  assert.equal(out.filter((o) => o.outcome === "waiting_on_someone_else").length, 1);
  assert.equal(val(await s.r.memoryPage(s.dp, 1)).rows.filter((r) => has(r.data)).length, 1, "the teammate's memory is untouched");
});

test("quick route: promoted copy removed over REST; knowledge-base file deleted", async () => {
  const s = await setup();
  const mem = val(await s.r.memoryPage(s.dp, 1)).rows[0]!;
  val(await s.w.memoryPromote(s.dp, [mem.id], WRITER));
  s.fake.addKnowledgeFile(s.dp, `Gate codes. The ${LABEL} is ${VALUE}.`);
  const inv = await find(s.r, { datapackId: s.dp, label: LABEL, matcher: s.m, myUserId: s.owner.userId });
  const { run } = runner({ ...s, inv }, inv.copies.map((c) => c.key));
  const out = await quickRoute(s.w, run, inv, s.m, { seedFor: s.seedFor });
  assert.equal(out.find((o) => o.store === "promoted")?.outcome, "removed");
  assert.equal(out.find((o) => o.store === "knowledge_base")?.outcome, "removed");
  assert.ok(!has(val(await s.r.knowledgebaseSearch(s.dp, ASK))));
});

test("quick route: a copy only search can reach is reported Still there", async () => {
  const s = await setup({ optOut: false });
  val(await s.w.conversationDelete(s.dp, s.facts[0]!.conv, WRITER));
  s.fake.advance(3 * 3600_000);
  const inv = await find(s.r, { datapackId: s.dp, label: LABEL, matcher: s.m, myUserId: s.owner.userId });
  const { run } = runner({ ...s, inv }, inv.copies.map((c) => c.key));
  const out = await quickRoute(s.w, run, inv, s.m, { seedFor: s.seedFor });
  assert.equal(out.find((o) => o.store === "search_only")?.outcome, "still_there");
});

test("quick route: only approved copies are touched", async () => {
  const s = await setup();
  const first = s.inv.copies.filter((c) => c.conversationId === s.facts[0]!.conv || (c.store === "memory" && c.conversationId?.replace(/-/g, "") === s.facts[0]!.conv));
  const { run } = runner(s, first.map((c) => c.key));
  await quickRoute(s.w, run, s.inv, s.m, { seedFor: s.seedFor });
  assert.ok(has(val(await s.r.conversationGet(s.dp, s.facts[1]!.conv, WRITER))), "the unapproved message is untouched");
  assert.throws(() => run.requireApproved("memory:not-approved"), NotApproved);
});

test("a changed approved list is refused", async () => {
  const s = await setup();
  const store = new MemoryJobStore();
  JobRunner.open(store, { id: "j", kind: "quick", datapackId: s.dp, approved: ["memory:a"] }, s.clock);
  assert.throws(() => JobRunner.open(store, { id: "j", kind: "quick", datapackId: s.dp, approved: ["memory:a", "memory:b"] }, s.clock), ApprovalChanged);
  const saved = store.load("j")!;
  saved.approved.push("memory:b");
  store.save(saved);
  assert.throws(() => JobRunner.open(store, { id: "j", kind: "quick", datapackId: s.dp, approved: ["memory:a", "memory:b"] }, s.clock), ApprovalChanged);
});

test("the job store never holds the words", async () => {
  const s = await setup();
  const { run, store } = runner(s);
  await quickRoute(s.w, run, s.inv, s.m, { seedFor: s.seedFor });
  assert.equal(has(store.dump()), false);
});

test("a failed step keeps Meko's error code and detail, with the words masked, in the outcome and on the receipt", async () => {
  const { buildReceipt } = await import("../src/receipt.ts");
  const { check } = await import("../src/checker.ts");
  const s = await setup();
  s.fake.faults.failOverwrite = { code: "INTERNAL_ERROR", detail: `Could not save: the value ${VALUE} was rejected. ${"x".repeat(400)}`, times: 1 };
  const { run } = runner(s);
  const out = await quickRoute(s.w, run, s.inv, s.m, { seedFor: s.seedFor });
  const failed = out.filter((o) => o.outcome === "failed");
  assert.equal(failed.length, 1);
  assert.equal(failed[0]!.error?.code, "INTERNAL_ERROR");
  assert.match(failed[0]!.error!.detail!, /^Could not save: the value ••• was rejected\./);
  assert.ok(failed[0]!.error!.detail!.length <= 300, "the detail is capped");
  const report = await check(s.r, { datapackId: s.dp, label: LABEL, matcher: s.m, now: () => s.fake.now });
  const r = buildReceipt({ jobId: "j", route: "clean_in_place", startedAt: "a", endedAt: "b", datapackId: s.dp, countsBefore: {}, report,
    actions: out.map((o) => ({ key: o.key, store: o.store, tool: o.action, result: o.outcome, at: "t", error: o.error })) });
  const acts = r.actions.filter((a) => a.error);
  assert.deepEqual(acts.map((a) => a.error!.code), ["INTERNAL_ERROR"]);
  assert.ok(!has(out) && !has(r), "neither the outcomes nor the receipt hold the words");
  assert.ok(r.actions.filter((a) => a.result !== "failed").every((a) => !("error" in a)), "steps that worked carry no error");
});

test("a follow-up receipt is chained to the first and verifies; the first is left as it was", async () => {
  const { buildReceipt, signReceipt, verifyReceipt, newKeyPair, receiptHash } = await import("../src/receipt.ts");
  const { check } = await import("../src/checker.ts");
  const { checkerHelpers } = await import("../src/checker-helpers.ts");
  const s = await setup();
  s.fake.faults.failOverwrite = { code: "INTERNAL_ERROR", detail: "Could not save the message.", times: 1 };
  const kp = newKeyPair();
  const first = await quickRoute(s.w, runner(s).run, s.inv, s.m, { seedFor: s.seedFor });
  const rep1 = await check(s.r, { datapackId: s.dp, label: LABEL, matcher: s.m, helpers: checkerHelpers(s.w, s.clock), now: () => s.fake.now });
  const r1 = signReceipt(buildReceipt({ jobId: "j", route: "clean_in_place", startedAt: "a", endedAt: "b", datapackId: s.dp, countsBefore: {}, report: rep1,
    actions: first.map((o) => ({ key: o.key, store: o.store, tool: o.action, result: o.outcome, at: "t", error: o.error })) }), kp.privateKey);
  assert.notEqual(r1.result, "gone");
  const saved1 = JSON.stringify(r1);
  const inv2 = await find(s.r, { datapackId: s.dp, label: LABEL, matcher: s.m, myUserId: s.owner.userId });
  const second = await quickRoute(s.w, runner(s, inv2.copies.map((c) => c.key), new MemoryJobStore(), "job-2").run, inv2, s.m, { seedFor: s.seedFor });
  const rep2 = await check(s.r, { datapackId: s.dp, label: LABEL, matcher: s.m, helpers: checkerHelpers(s.w, s.clock), now: () => s.fake.now });
  const r2 = signReceipt(buildReceipt({ kind: "follow_up", previous: r1, jobId: "j", route: "clean_in_place", startedAt: "c", endedAt: "d", datapackId: s.dp, countsBefore: {}, report: rep2,
    actions: second.map((o) => ({ key: o.key, store: o.store, tool: o.action, result: o.outcome, at: "t", error: o.error })) }), kp.privateKey);
  assert.equal(r2.kind, "follow_up");
  assert.equal(r2.previous, receiptHash(r1));
  assert.equal(r2.result, "gone");
  const v = verifyReceipt(r2, kp.publicKey, r1);
  assert.ok(v.signature && v.resultsFollow && v.link, v.problems.join("; "));
  assert.equal(JSON.stringify(r1), saved1, "the first receipt is unchanged");
});
