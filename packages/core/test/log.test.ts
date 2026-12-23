// unsay-log (sections 6.1, 6.6, 6.7, 5.4) on the fake Meko server.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Matcher, find, quickRoute, check, checkerHelpers, JobRunner, MemoryJobStore, UnsayLog, LOG_NAME, waitFromLessons, recordQuickJob, extractionMsFor, DEFAULT_EXTRACTION_WAIT_MS } from "../src/index.ts";
import { world, datapack, plant, val, LABEL, VALUE } from "./helpers.ts";

async function withLog() {
  const w0 = world();
  const dp = await datapack(w0.w, "pack", true);
  const logId = await datapack(w0.w, LOG_NAME, true);
  return { ...w0, dp, logId, log: (await UnsayLog.open(w0.w))! };
}

test("no unsay-log: open answers null and nothing is created", async () => {
  const w0 = world();
  assert.equal(await UnsayLog.open(w0.w), null);
  assert.equal(w0.meter.counts["datapack_create"] ?? 0, 0);
});

test("the wait: the default until 3 jobs agree, then 1.5 times the slowest, within 5 s and the default", () => {
  const l = (s: number[]) => s.map((x, i) => ({ job: String(i), extractionMs: x * 1000 }));
  assert.equal(waitFromLessons(l([10, 11])).waitMs, DEFAULT_EXTRACTION_WAIT_MS);
  assert.equal(waitFromLessons(l([10, 11, 12])).waitMs, 18_000);
  assert.equal(waitFromLessons(l([1, 1, 1])).waitMs, 5_000);
  assert.equal(waitFromLessons(l([50, 50, 50])).waitMs, DEFAULT_EXTRACTION_WAIT_MS);
  assert.equal(waitFromLessons(l([10, 11, 12]), 20_000).waitMs, 18_000);
  assert.match(waitFromLessons(l([10, 11, 12])).because, /3 past jobs/);
});

test("a job's decisions, lesson and receipt go into unsay-log, read back word for word, without the words", async () => {
  const s = await withLog();
  const f = await plant(s.w, s.dp, "a");
  const savedAt = s.fake.now;
  s.fake.advance(20_000);
  const m = new Matcher(VALUE);
  s.guard.arm(VALUE);
  const extractionMs = await extractionMsFor(s.r, s.dp, f.conv, savedAt - 1);
  assert.ok(extractionMs !== null && extractionMs > 0 && extractionMs <= 20_000, "the memory's own time gives the extraction time");
  const wait = waitFromLessons(await s.log.pastTimings());
  const inv = await find(s.r, { datapackId: s.dp, label: LABEL, matcher: m });
  const run = JobRunner.open(new MemoryJobStore(), { id: "j1", kind: "quick", datapackId: s.dp, approved: inv.copies.map((c) => c.key) }, s.clock);
  const outcomes = await quickRoute(s.w, run, inv, m, { seedFor: () => f.seed, extractionWaitMs: wait.waitMs });
  const report = await check(s.r, { datapackId: s.dp, label: LABEL, matcher: m, helpers: checkerHelpers(s.w, s.clock), now: () => s.fake.now });
  const receipt = { version: 1, job_id: "j1", result: report.overall };
  const rec = await recordQuickJob(s.log, { jobId: "j1", m, inv, outcomes, report, wait, extractionMs, receipt });
  assert.equal(rec.turns, 6);
  const jobs = await s.log.jobs();
  assert.deepEqual(jobs.map((j) => j.jobId), ["j1"]);
  const turns = await s.log.readJob(jobs[0]!.conversationId);
  assert.deepEqual(turns.map((t) => t.step), ["Found 2 copies", "Clean in place", `Waited ${wait.waitMs / 1000} seconds before deleting memories`, "Removed or cleaned 2 of 2", "Checker: gone", "Receipt stored"]);
  assert.ok(turns.every((t) => !m.test(t.step) && !m.test(t.because) && !t.because.includes(LABEL)), "no words, no label");
  assert.deepEqual(await s.log.readReceipt(rec.receiptHash), receipt, "the receipt comes back from artifact_get");
  assert.equal((await s.log.lessons()).length, 1);
  s.fake.advance(5_000);
  assert.equal((await s.log.pastTimings()).length, 1, "one context_search finds the lesson");
});

test("a log record that holds the words is refused before it is sent", async () => {
  const s = await withLog();
  const t = await s.log.startJob("j2", new Matcher(VALUE));
  const sent = s.meter.counts["conversation_add_message"] ?? 0;
  await assert.rejects(t.decision("Found it", `The value was ${VALUE.toLowerCase()}`), /held the words/);
  assert.equal(s.meter.counts["conversation_add_message"] ?? 0, sent);
});

test("the confirm pass: a memory that appears after a too-short wait is found and deleted", async () => {
  const s = world({ extractionDelayMs: 30_000 });
  const dp = await datapack(s.w, "pack", true);
  const f = await plant(s.w, dp, "a");
  const m = new Matcher(VALUE);
  s.guard.arm(VALUE);
  const inv = await find(s.r, { datapackId: dp, label: LABEL, matcher: m });
  assert.ok(!inv.copies.some((c) => c.store === "memory"), "extraction has not run yet");
  const run = JobRunner.open(new MemoryJobStore(), { id: "j3", kind: "quick", datapackId: dp, approved: inv.copies.map((c) => c.key) }, s.clock);
  const stats = { listings: 0, waitedMs: 0 };
  const out = await quickRoute(s.w, run, inv, m, { seedFor: () => f.seed, extractionWaitMs: 5_000, confirmMs: 25_000, stats });
  assert.ok(out.some((o) => /confirm round/.test(o.detail ?? "") && o.outcome === "removed"), "the late memory was deleted");
  assert.ok(stats.listings >= 2);
  const left = val(await s.r.memoryPage(dp, 1, 100)).rows.filter((x) => m.test(x.data));
  assert.equal(left.length, 0);
});

test("the learning measurement: after 3 jobs the wait comes from the log and the jobs get faster, all Gone", async () => {
  const { execFileSync } = await import("node:child_process");
  const { mkdtempSync, readFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const out = join(mkdtempSync(join(tmpdir(), "unsay-learn-")), "l.json");
  execFileSync(process.execPath, [join(import.meta.dirname, "..", "..", "..", "scripts", "plan", "learning-fake.ts"), "--out", out], { stdio: "ignore", env: { ...process.env, NODE_NO_WARNINGS: "1" } });
  const r = JSON.parse(readFileSync(out, "utf8"));
  assert.equal(r.first_10.gone + r.next_10.gone, 20);
  assert.deepEqual(r.rows.slice(0, 3).map((x: { wait_seconds: number }) => x.wait_seconds), [60, 60, 60]);
  assert.ok(r.rows.slice(3).every((x: { wait_seconds: number }) => x.wait_seconds < 60));
  assert.ok(r.next_10.avg_job_seconds < r.first_10.avg_job_seconds);
  assert.ok(r.rows.every((x: { receipt_read_back: boolean }) => x.receipt_read_back));
});

test("adopting a hand-made unsay-log: empty, search switched off and read back, probe marked skipped", async () => {
  const { adoptLog } = await import("../src/index.ts");
  const w0 = world();
  assert.equal((await adoptLog(w0.r, w0.w)).refused, "unsay-log does not exist", "never created here");
  assert.equal(w0.meter.counts["datapack_create"] ?? 0, 0);
  await datapack(w0.w, LOG_NAME, false); // made by hand: search still on
  const res = await adoptLog(w0.r, w0.w);
  assert.ok(res.ok, res.refused ?? "");
  assert.deepEqual(res.steps.map((s) => s.step), ["datapack_list", "conversation_list", "memory_get_all", "promoted memories", "datapack_describe", "datapack_update opt out", "datapack_describe read back", "conversation_create", "probe message"]);
  assert.equal(res.steps.at(-1)!.detail["conversation_search_skipped"], "datapack_opted_out");
  assert.equal(w0.meter.counts["conversation_add_message"], 1, "one turn: the probe");
});

test("adopting unsay-log is refused if it already holds a conversation or a memory, and nothing is saved", async () => {
  const { adoptLog } = await import("../src/index.ts");
  for (const what of ["conversation", "memory"] as const) {
    const w0 = world();
    const id = await datapack(w0.w, LOG_NAME, false);
    if (what === "conversation") val(await w0.w.conversationCreate(id, "someone_else", "theirs"));
    else { val(await w0.w.memoryAdd(id, "someone_else", "A note someone kept here about the allotment rota")); w0.fake.advance(1000); }
    const before = { ...w0.meter.counts };
    const res = await adoptLog(w0.r, w0.w);
    assert.equal(res.ok, false);
    assert.match(res.refused!, what === "conversation" ? /holds conversations/ : /holds memories/);
    assert.equal((w0.meter.counts["datapack_update"] ?? 0) - (before["datapack_update"] ?? 0), 0, "the setting is not touched");
    assert.equal((w0.meter.counts["conversation_add_message"] ?? 0) - (before["conversation_add_message"] ?? 0), 0, "nothing is saved");
  }
});

test("adopting unsay-log stops if the probe is not marked skipped", async () => {
  const { adoptLog } = await import("../src/index.ts");
  const w0 = world();
  await datapack(w0.w, LOG_NAME, false);
  // The setting reads back as off, but the first save is not marked skipped (as if it did not take).
  const orig = w0.w.addMessage.bind(w0.w);
  w0.w.addMessage = (async (...a: Parameters<typeof orig>) => { const r = await orig(...a); if (r.ok) delete (r.value as { conversation_search_skipped?: string }).conversation_search_skipped; return r; }) as typeof orig;
  const res = await adoptLog(w0.r, w0.w);
  assert.equal(res.ok, false);
  assert.match(res.refused!, /not marked skipped/);
});
