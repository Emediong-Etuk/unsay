import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { find } from "../src/finder.ts";
import { prepareMove, finishMove, MOVE_WARNINGS } from "../src/move.ts";
import { deleteOldDatapack, missingConditions, DeleteRefused } from "../src/move-delete.ts";
import { quickRoute } from "../src/remover.ts";
import { JobRunner, MemoryJobStore, CrashSimulated } from "../src/job.ts";
import { Matcher } from "../src/matcher.ts";
import { world, datapack, plant, val, has, VALUE, LABEL, ASK, WRITER } from "./helpers.ts";

const KEEP = ["Bike shed key is under the blue pot", "The allotment rota starts on Mondays", "Choir practice moved to Thursday evenings"];

async function setup(opts: { reword?: boolean; optOut?: boolean } = {}) {
  const w0 = world();
  // Another datapack, so this one is not the user's last.
  await datapack(w0.w, "other", true);
  const dp = await datapack(w0.w, "old-pack", opts.optOut ?? false);
  await plant(w0.w, dp, "a");
  w0.fake.advance(12_000);
  for (const k of KEEP) val(await w0.w.memoryAdd(dp, WRITER, k));
  if (opts.reword) w0.fake.faults.rewordOnAdd = (t) => `User noted that ${t.charAt(0).toLowerCase()}${t.slice(1)} on 18 Dec`;
  const m = new Matcher(VALUE);
  const inv = await find(w0.r, { datapackId: dp, label: LABEL, matcher: m, myUserId: w0.owner.userId });
  return { ...w0, dp, m, inv };
}

const input = (s: Awaited<ReturnType<typeof setup>>) => ({
  inv: s.inv, oldName: "old-pack", newName: "old-pack-moved", myUserId: s.owner.userId, isOwner: true, ownedDatapacks: 3, isDefault: false,
});

function open(s: Awaited<ReturnType<typeof setup>>, store = new MemoryJobStore(), crashAt: number | null = null) {
  return JobRunner.open(store, { id: "move-1", kind: "move", datapackId: s.dp, approved: s.inv.copies.map((c) => c.key) }, s.clock, crashAt);
}

test("move: new datapack passes the three-part gate; kept memories copied exactly; the words are not copied", async () => {
  const s = await setup();
  const res = await prepareMove(s.w, open(s), input(s), s.m);
  assert.equal(res.status, "ready_to_check");
  if (res.status !== "ready_to_check") return;
  assert.deepEqual(res.gate, { describeOptOut: true, testSkipped: true, searchReturnedTest: false, testMemoriesDeleted: res.gate.testMemoriesDeleted });
  assert.equal(res.keptAllMatched, true);
  assert.equal(res.copies.length, KEEP.length);
  const rows = val(await s.r.memoryPage(res.newDatapackId, 1)).rows;
  assert.deepEqual(rows.map((r) => r.data).sort(), [...KEEP].sort());
  assert.ok(rows.every((r) => typeof r.metadata?.["unsay_original_created_at"] === "string"), "original date kept in metadata");
  assert.ok(!has(rows));
  assert.ok(has(val(await s.r.conversationGet(s.dp, s.inv.copies.find((c) => c.store === "conversation")!.conversationId!, WRITER))), "old datapack untouched before step 9");
});

test("move: when memory_add rewrites the text, memory_update restores it exactly", async () => {
  const s = await setup({ reword: true });
  const res = await prepareMove(s.w, open(s), input(s), s.m);
  assert.equal(res.status, "ready_to_check");
  if (res.status !== "ready_to_check") return;
  assert.ok(res.copies.every((c) => c.restored && c.exact));
  assert.deepEqual(val(await s.r.memoryPage(res.newDatapackId, 1)).rows.map((r) => r.data).sort(), [...KEEP].sort());
});

test("move: if Meko refuses to create the datapack, stop with a clear message and change nothing", async () => {
  const s = await setup();
  // The fake allows 10, and deleted ones count.
  for (let i = 0; i < 20 && (await s.w.datapackCreate(`fill-${i}`, "fill")).ok; i++);
  const before = s.fake.dump();
  const res = await prepareMove(s.w, open(s), input(s), s.m);
  assert.equal(res.status, "stopped");
  if (res.status === "stopped") assert.match(res.reason, /allowance is used up.*Nothing was changed/);
  assert.equal(s.fake.dump(), before);
  assert.ok(MOVE_WARNINGS.some((w) => /deleted datapacks/.test(w)));
});

test("move: refused for a non-owner, the default datapack and the last datapack; first aid offered", async () => {
  const s = await setup();
  for (const over of [{ isOwner: false }, { isDefault: true }, { ownedDatapacks: 1 }]) {
    const res = await prepareMove(s.w, open(s), { ...input(s), ...over }, s.m);
    assert.equal(res.status, "refused");
    if (res.status === "refused") assert.ok(res.firstAid.length > 0);
  }
});

test("step 9: refused unless all four conditions hold; when they do, the old id is refused afterwards", async () => {
  const s = await setup();
  const run = open(s);
  const res = await prepareMove(s.w, run, input(s), s.m);
  assert.equal(res.status, "ready_to_check");
  // No passed check yet.
  await assert.rejects(finishMove(run, s.owner.transport, s.guard, s.meter, s.r, "old-pack"), DeleteRefused);
  await run.step("check_new", async () => ({ passed: true }));
  await assert.rejects(finishMove(run, s.owner.transport, s.guard, s.meter, s.r, "old-pakc"), DeleteRefused);
  assert.ok(!val(await s.r.datapackList()).every((d) => d.datapack_id !== s.dp), "still there after refusals");
  const done = await finishMove(run, s.owner.transport, s.guard, s.meter, s.r, "old-pack");
  assert.equal(done.deleted, "deleted");
  assert.equal(done.oldIdRefused, true);
  assert.ok(!has(val(await s.r.contextSearch(done.newDatapackId, ASK))));
});

test("step 9 conditions: each one alone blocks the delete", async () => {
  const ok = { isOwner: true, newDatapackCheckPassed: true, everyKeptMemoryMatched: true, typedName: "p", oldName: "p" };
  assert.deepEqual(missingConditions(ok), []);
  for (const bad of [{ isOwner: false }, { newDatapackCheckPassed: false }, { everyKeptMemoryMatched: false }, { typedName: "P" }, { typedName: "", oldName: "" }]) {
    assert.equal(missingConditions({ ...ok, ...bad }).length, 1, JSON.stringify(bad));
  }
  const s = await setup();
  await assert.rejects(deleteOldDatapack(s.owner.transport, s.guard, s.meter, s.dp, { ...ok, isOwner: false }), DeleteRefused);
  assert.ok(!s.fake.callLog.some((c) => c.name === "datapack_delete"), "nothing sent");
});

test("datapack_delete appears in exactly one source file, and memory_delete_all in none", () => {
  const root = join(import.meta.dirname, "..", "src");
  const files: string[] = [];
  const walk = (d: string) => { for (const e of readdirSync(d, { withFileTypes: true })) e.isDirectory() ? walk(join(d, e.name)) : e.name.endsWith(".ts") && files.push(join(d, e.name)); };
  walk(root);
  const isFake = (f: string) => f.includes(join("src", "fake"));
  const withDelete = files.filter((f) => !isFake(f) && readFileSync(f, "utf8").includes("\"datapack_delete\""));
  assert.deepEqual(withDelete.map((f) => f.slice(root.length + 1)), ["move-delete.ts"]);
  assert.deepEqual(files.filter((f) => !isFake(f) && readFileSync(f, "utf8").includes("memory_delete_all")), []);
});

// Crash recovery: kill the job after every recorded step, resume it, and check the end
// state is the same as an uninterrupted run, and the original text is never written again.
test("crash recovery, quick route: crash after every step, resume, end state clean, original never rewritten", async (t) => {
  let crashes = 0;
  for (let k = 1; k < 200; k++) {
    const s = await setup({ optOut: true });
    const facts = s.inv.copies.filter((c) => c.store === "conversation");
    const seed = "a";
    const seedFor = () => seed;
    const store = new MemoryJobStore();
    const opts = { id: "q", kind: "quick" as const, datapackId: s.dp, approved: s.inv.copies.map((c) => c.key) };
    const startCalls = s.fake.callLog.length;
    let crashed = false;
    try {
      await quickRoute(s.w, JobRunner.open(store, opts, s.clock, k), s.inv, s.m, { seedFor });
    } catch (e) {
      if (!(e instanceof CrashSimulated)) throw e;
      crashed = true;
      crashes++;
      const out = await quickRoute(s.w, JobRunner.open(store, opts, s.clock), s.inv, s.m, { seedFor });
      assert.ok(out.every((o) => o.outcome === "cleaned" || o.outcome === "removed"), `crash at ${k}: ${JSON.stringify(out)}`);
    }
    for (const f of facts) assert.ok(!has(val(await s.r.conversationGet(s.dp, f.conversationId!, WRITER))), `crash at ${k}: message`);
    assert.ok(!has(val(await s.r.memoryPage(s.dp, 1)).rows), `crash at ${k}: memories`);
    const resent = s.fake.callLog.slice(startCalls).filter((c) => c.name === "conversation_add_message" && has(c.args));
    assert.equal(resent.length, 0, `crash at ${k}: original text written again`);
    if (!crashed) break; // k is past the last record: every crash point has been tried
  }
  t.diagnostic(`crash points tried: ${crashes}`);
  assert.ok(crashes >= 8, `tried ${crashes} crash points`);
});

test("crash recovery, move: crash after every step, resume, no duplicate datapack or copies", async (t) => {
  let crashes = 0;
  for (let k = 1; k < 200; k++) {
    const s = await setup({ reword: true });
    const store = new MemoryJobStore();
    let crashed = false;
    let res;
    try {
      res = await prepareMove(s.w, open(s, store, k), input(s), s.m);
    } catch (e) {
      if (!(e instanceof CrashSimulated)) throw e;
      crashed = true;
      crashes++;
      res = await prepareMove(s.w, open(s, store), input(s), s.m);
    }
    assert.equal(res.status, "ready_to_check", `crash at ${k}: ${JSON.stringify(res)}`);
    if (res.status !== "ready_to_check") return;
    const moved = val(await s.r.datapackList()).filter((d) => d.datapack_name === "old-pack-moved");
    assert.equal(moved.length, 1, `crash at ${k}: one new datapack`);
    const rows = val(await s.r.memoryPage(res.newDatapackId, 1)).rows;
    assert.deepEqual(rows.map((r) => r.data).sort(), [...KEEP].sort(), `crash at ${k}: copies exact, no duplicates`);
    assert.equal(res.keptAllMatched, true);
    assert.equal(has(store.dump()), false);
    if (!crashed) break;
  }
  t.diagnostic(`crash points tried: ${crashes}`);
  assert.ok(crashes >= 10, `tried ${crashes} crash points`);
});

// ---------- a new datapack made by hand in the portal (finding 19: datapack_create fails there)

const handInput = (s: Awaited<ReturnType<typeof setup>>, newName = "made-by-hand") => ({ ...input(s), newName, handMade: true });
const creates = (s: Awaited<ReturnType<typeof setup>>) => s.meter.counts["datapack_create"] ?? 0;

test("move, hand-made datapack: an empty one is checked, gated and used; Unsay creates no datapack; step 9 still runs", async () => {
  const s = await setup();
  const made = await datapack(s.w, "made-by-hand", false); // the user, in the portal: search left on
  const before = creates(s);
  const run = open(s);
  const res = await prepareMove(s.w, run, handInput(s), s.m);
  assert.equal(res.status, "ready_to_check");
  if (res.status !== "ready_to_check") return;
  assert.equal(res.newDatapackId, made);
  assert.equal(creates(s), before, "datapack_create never called");
  assert.deepEqual(res.gate, { describeOptOut: true, testSkipped: true, searchReturnedTest: false, testMemoriesDeleted: res.gate.testMemoriesDeleted });
  assert.equal(val(await s.r.datapackDescribe(made)).conversation_search_opt_out, true, "search switched off and read back");
  const steps = run.result<{ steps: { step: string; ok: boolean }[] }>("hand_made_datapack")!.steps;
  assert.deepEqual(steps.map((x) => x.step), ["datapack_list", "conversation_list", "memory_get_all", "promoted memories", "datapack_describe"]);
  assert.ok(steps.every((x) => x.ok));
  assert.ok(!JSON.stringify(steps).includes("postgres"), "no connection string kept");
  assert.equal(res.keptAllMatched, true);
  assert.deepEqual(val(await s.r.memoryPage(made, 1)).rows.map((r) => r.data).sort(), [...KEEP].sort());
  const { check } = await import("../src/checker.ts");
  const { checkerHelpers } = await import("../src/checker-helpers.ts");
  const rep = await run.step("check_new", async () => check(s.r, { datapackId: made, label: LABEL, matcher: s.m, myUserId: s.owner.userId, helpers: checkerHelpers(s.w, s.clock), now: () => s.fake.now }));
  assert.equal(rep.passed, true);
  const done = await finishMove(run, s.owner.transport, s.guard, s.meter, s.r, "old-pack");
  assert.equal(done.deleted, "deleted");
  assert.equal(done.oldIdRefused, true);
  assert.equal(done.newDatapackId, made);
});

test("move, hand-made datapack: refused if it holds a conversation, a memory or a shared memory; nothing is saved or switched", async () => {
  for (const fill of ["conversation", "memory", "promoted"] as const) {
    const s = await setup();
    const made = await datapack(s.w, "made-by-hand", false);
    if (fill === "conversation") val(await s.w.conversationCreate(made, WRITER, "already here"));
    else {
      const id = val(await s.w.memoryAdd(made, WRITER, "Something the user already keeps here"))[0]!.id;
      if (fill === "promoted") val(await s.w.memoryPromote(made, [id], WRITER));
    }
    const mems = () => s.r.memoryPage(made, 1, 100, { promoted: false }).then((r) => val(r).rows.length);
    const memsBefore = await mems();
    const turnsBefore = s.meter.counts["conversation_add_message"] ?? 0;
    const res = await prepareMove(s.w, open(s), handInput(s), s.m);
    assert.equal(res.status, "stopped", fill);
    if (res.status !== "stopped") continue;
    assert.match(res.reason, /already holds/);
    assert.equal(res.newDatapackId, undefined);
    assert.equal(val(await s.r.datapackDescribe(made)).conversation_search_opt_out ?? false, false, `${fill}: setting not touched`);
    assert.equal(s.meter.counts["conversation_add_message"] ?? 0, turnsBefore, `${fill}: no test message`);
    assert.equal(await mems(), memsBefore, `${fill}: nothing copied`);
  }
});

test("move, hand-made datapack: missing, named twice, or the old one itself is refused, and none is created", async () => {
  const s = await setup();
  const before = creates(s);
  const missing = await prepareMove(s.w, open(s), handInput(s, "not-made-yet"), s.m);
  assert.equal(missing.status, "stopped");
  assert.match((missing as { reason: string }).reason, /no datapack has that name/);
  const self = await prepareMove(s.w, open(s, new MemoryJobStore()), handInput(s, "old-pack"), s.m);
  assert.match((self as { reason: string }).reason, /being moved/);
  assert.equal(creates(s), before, "Unsay created no datapack");
  await datapack(s.w, "twice", false);
  await datapack(s.w, "twice", false).catch(() => null);
  const n = val(await s.r.datapackList()).filter((d) => d.datapack_name === "twice").length;
  if (n === 2) {
    const twice = await prepareMove(s.w, open(s, new MemoryJobStore()), handInput(s, "twice"), s.m);
    assert.match((twice as { reason: string }).reason, /more than one/);
  }
});

test("move, hand-made datapack: stops before copying if the test message is not marked skipped", async () => {
  const s = await setup();
  const made = await datapack(s.w, "made-by-hand", false);
  const orig = s.w.addMessage.bind(s.w);
  s.w.addMessage = (async (...a: Parameters<typeof orig>) => { const r = await orig(...a); if (r.ok) delete (r.value as { conversation_search_skipped?: string }).conversation_search_skipped; return r; }) as typeof orig;
  const res = await prepareMove(s.w, open(s), handInput(s), s.m);
  assert.equal(res.status, "stopped");
  assert.match((res as { reason: string }).reason, /could not prove/);
  assert.equal(val(await s.r.memoryPage(made, 1)).rows.filter((r) => KEEP.includes(r.data)).length, 0, "nothing copied");
});
