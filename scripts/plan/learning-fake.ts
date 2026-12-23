// Section 6.6 on the fake Meko server: 20 quick-route jobs with unsay-log on. Before each job the
// Remover reads past timings with one context_search on unsay-log and sets its wait from them;
// after it, the job's decisions, lesson and receipt go into the log. Compares checks needed and
// time for the first 10 jobs with the next 10, and reports the result even if nothing improves.
//   node scripts/plan/learning-fake.ts [--out file]
// Nothing is spent: this is the fake server. Its extraction time is fixed (11 s by default), so the
// numbers show the mechanism, not Meko's real timings; live timings come once unsay-log exists.
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { randomBytes } from "node:crypto";
import {
  FakeMeko, MekoReader, MekoWriter, WordsGuard, UsageMeter, Matcher, find, quickRoute, check, checkerHelpers,
  JobRunner, MemoryJobStore, buildReceipt, newKeyPair, signReceipt, UnsayLog, LOG_NAME, waitFromLessons,
  recordQuickJob, extractionMsFor,
} from "../../packages/core/src/index.ts";
import type { Clock, Result } from "../../packages/core/src/index.ts";

const args = process.argv.slice(2);
const OUT = args.includes("--out") ? args[args.indexOf("--out") + 1]! : join(import.meta.dirname, "..", "..", "evidence", "learning", "learning-fake.json");
const JOBS = 20;
const val = <T,>(x: Result<T>): T => { if (!x.ok) throw new Error(`fake Meko answered ${x.error.code}`); return x.value; };

const fake = new FakeMeko();
const owner = fake.account("owner");
const clock: Clock = { sleep: async (ms) => fake.advance(ms), now: () => fake.now };
const guard = new WordsGuard();
const meter = new UsageMeter();
const r = new MekoReader(owner.transport, guard, meter);
const w = new MekoWriter(owner.transport, guard, meter);
const kp = newKeyPair();

const dp = val(await w.datapackCreate("unsay-phase0b-b1", "fake")).datapack_id;
val(await w.setConversationSearchOptOut(dp, true));
const logId = val(await w.datapackCreate(LOG_NAME, "Unsay's own records")).datapack_id;
val(await w.setConversationSearchOptOut(logId, true));
const log = (await UnsayLog.open(w))!;
for (let i = 0; i < 3; i++) val(await w.memoryAdd(dp, "writer", `Harmless kept note number ${i + 1} about the allotment rota`));
fake.advance(12_000);

const code = () => { const a = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; const p = () => Array.from(randomBytes(3), (b) => a[b % a.length]).join(""); return `${p()}-${p()}${a[randomBytes(1)[0]! % a.length]}`; };
const rows: Record<string, unknown>[] = [];
for (let k = 1; k <= JOBS; k++) {
  const label = `side gate code at the depot number ${k}`, value = code(), seed = `seed-${k}`;
  const t0 = fake.now, calls0 = { ...meter.counts };
  const conv = val(await w.conversationCreate(dp, "writer", `fact ${k}`)).id;
  const savedAt = fake.now;
  val(await w.addMessage(dp, conv, "writer", seed, `Note for the team: the ${label} is ${value}.`, `Noted. The ${label} is ${value}.`));
  await clock.sleep(20_000);
  const m = new Matcher(value);
  guard.arm(value);
  const extractionMs = await extractionMsFor(r, dp, conv, savedAt);
  const lessons = await log.pastTimings();
  const wait = waitFromLessons(lessons);
  const inv = await find(r, { datapackId: dp, label, matcher: m });
  const run = JobRunner.open(new MemoryJobStore(), { id: `learn-${k}`, kind: "quick", datapackId: dp, approved: inv.copies.map((c) => c.key) }, clock);
  const stats = { listings: 0, waitedMs: 0 };
  const tr = fake.now;
  const outcomes = await quickRoute(w, run, inv, m, { seedFor: (c) => (c === conv ? seed : undefined), extractionWaitMs: wait.waitMs, confirmMs: 5_000, stats });
  const removerMs = fake.now - tr;
  const report = await check(r, { datapackId: dp, label, matcher: m, helpers: checkerHelpers(w, clock), now: () => fake.now });
  const receipt = signReceipt(buildReceipt({
    jobId: `learn-${k}`, route: "clean_in_place", startedAt: new Date(t0).toISOString(), endedAt: new Date(fake.now).toISOString(), datapackId: dp,
    countsBefore: {}, actions: outcomes.map((x) => ({ key: x.key, store: x.store, tool: x.action, result: x.outcome, at: new Date(fake.now).toISOString() })), report,
  }), kp.privateKey);
  const rec = await recordQuickJob(log, { jobId: `learn-${k}`, m, inv, outcomes, report, wait, extractionMs, receipt });
  guard.disarm();
  const spent = Object.fromEntries(Object.entries(meter.counts).map(([t, v]) => [t, v - (calls0[t] ?? 0)]).filter(([, v]) => (v as number) > 0));
  rows.push({
    job: k, result: report.overall, past_timings_used: lessons.length, wait_seconds: wait.waitMs / 1000, memory_listings: stats.listings,
    remover_seconds: removerMs / 1000, job_seconds: (fake.now - t0) / 1000, extraction_seconds: extractionMs === null ? null : extractionMs / 1000,
    log_turns: rec.turns, receipt_read_back: JSON.stringify(await log.readReceipt(rec.receiptHash)) === JSON.stringify(receipt), calls: spent,
  });
  console.log(`job ${k}: ${report.overall}, wait ${wait.waitMs / 1000} s from ${lessons.length} past timings, ${stats.listings} listings, ${(fake.now - t0) / 1000} s`);
}

const avg = (xs: Record<string, unknown>[], k: string) => Math.round((xs.reduce((a, x) => a + (x[k] as number), 0) / xs.length) * 10) / 10;
const part = (xs: Record<string, unknown>[]) => ({
  jobs: xs.length, gone: xs.filter((x) => x["result"] === "gone").length,
  avg_memory_listings: avg(xs, "memory_listings"), avg_wait_seconds: avg(xs, "wait_seconds"), avg_remover_seconds: avg(xs, "remover_seconds"), avg_job_seconds: avg(xs, "job_seconds"),
});
const first = part(rows.slice(0, 10)), next = part(rows.slice(10, 20));
const summary = {
  what: "Section 6.6 on the fake Meko server: 20 quick-route jobs, unsay-log on",
  note: "The fake server's extraction time is fixed, so this shows the mechanism, not Meko's real timings.",
  at: new Date().toISOString(), first_10: first, next_10: next,
  change: { memory_listings: Math.round((next.avg_memory_listings - first.avg_memory_listings) * 10) / 10, remover_seconds: Math.round((next.avg_remover_seconds - first.avg_remover_seconds) * 10) / 10, job_seconds: Math.round((next.avg_job_seconds - first.avg_job_seconds) * 10) / 10 },
  context_search_on_log_per_job: 1, rows,
};
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify(summary, null, 1) + "\n");
console.log(JSON.stringify({ first_10: first, next_10: next, change: summary.change }, null, 1));
