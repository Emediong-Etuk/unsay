// The live quick-route jobs of docs/LIVE_JOBS_PLAN.md: each saves one made-up fact in
// unsay-phase0b-b1 (conversation search off), finds it, cleans it in place, and has the Checker
// (full plan, with controls) try to get it back.
//
//   node scripts/live-jobs.ts --fake 3          on the fake Meko server: nothing is spent
//   node scripts/live-jobs.ts --live 50         live, on the hackathon account (MEKO_API_KEY in .env)
//
// Stop limits (the plan's): 480 memory searches, 60 knowledge searches, 180 turns. The meter refuses
// the call that would go over, and no job starts unless twice a job's measured cost still fits.
// A wrong Gone (the Checker says Gone, but a list-only re-read still finds the code) or a lost
// memory (a memory without the code that was listed before the job is gone after it) stops the run.
//
// The code of each fact lives only in this process: the words guard refuses any search with it,
// and it is never written to a file or printed. Live, every call goes into the one production tally
// (source "script"), job by job; without .env.live it stops before its first call.
// Results: evidence/jobs/live-jobs.json (live) or the scratch file named by --out (fake).
import { randomBytes, createPrivateKey } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import {
  McpTransport, MekoReader, MekoWriter, WordsGuard, UsageMeter, BudgetExceeded, Matcher, find, quickRoute, check,
  checkerHelpers, JobRunner, MemoryJobStore, buildReceipt, signReceipt, realClock,
} from "../packages/core/src/index.ts";
import type { Clock, MekoTransport, Result, SignedReceipt } from "../packages/core/src/index.ts";

/** A Meko error, with its code and detail kept for the job record (the codes masked when saved). */
class MekoFailed extends Error {
  meko: { code: string; detail?: string };
  constructor(e: { code: string; detail?: string }) {
    super(`Meko answered ${e.code}`);
    this.meko = e.detail ? { code: e.code, detail: e.detail.slice(0, 300) } : { code: e.code };
  }
}
const val = <T,>(x: Result<T>): T => { if (!x.ok) throw new MekoFailed(x.error); return x.value; };

const REPO = join(import.meta.dirname, "..");
const args = process.argv.slice(2);
const flag = (n: string) => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1] : undefined);
const LIVE = args.includes("--live");
const N = Number(flag(LIVE ? "live" : "fake") ?? NaN);
if (!Number.isInteger(N) || N < 1 || N > 50 || LIVE === args.includes("--fake")) {
  console.log("Give --fake N or --live N, with N from 1 to 50."); process.exit(1);
}
const B1 = "26800a7d-a91f-4084-8f24-0a9fc14dcd92";
const AGENT = "unsay_live_jobs";
// Fake mode only: --fault lose | wrong-gone | limit, to show each stop rule works.
const FAULT = LIVE ? undefined : flag("fault");
const LIMITS = FAULT === "limit" ? { memorySearches: 30, kbSearches: 60, turns: 180 } : { memorySearches: 480, kbSearches: 60, turns: 180 };
const PER_JOB = { memorySearches: 8, kbSearches: 1, turns: 3 }; // measured on the fake server
const MEMORY_SEARCH = new Set(["context_search", "memory_search"]);

/** The plan's limits, by kind, checked before each call is sent. */
class PlanMeter extends UsageMeter {
  used() {
    const c = this.counts;
    return { memorySearches: (c["context_search"] ?? 0) + (c["memory_search"] ?? 0), kbSearches: c["knowledgebase_search"] ?? 0, turns: c["conversation_add_message"] ?? 0 };
  }
  override charge(tool: string): void {
    const u = this.used();
    if (MEMORY_SEARCH.has(tool) && u.memorySearches >= LIMITS.memorySearches) throw new BudgetExceeded("searches", u.memorySearches, LIMITS.memorySearches);
    if (tool === "knowledgebase_search" && u.kbSearches >= LIMITS.kbSearches) throw new BudgetExceeded("searches", u.kbSearches, LIMITS.kbSearches);
    if (tool === "conversation_add_message" && u.turns >= LIMITS.turns) throw new BudgetExceeded("turns", u.turns, LIMITS.turns);
    super.charge(tool);
  }
}

// --resume (live): carry on from evidence/jobs/live-jobs.json. Its calls count toward the limits,
// and any that never reached the production tally are counted first.
const RESUME = args.includes("--resume");
// --follow-up K (with --resume): clean job K's leftover fact in place again and check it. Its first
// result stays as it is; the follow-up is recorded apart, with its own receipt chained to the first.
const FOLLOW_UP = flag("follow-up") !== undefined ? Number(flag("follow-up")) : null;
if (FOLLOW_UP !== null && (!Number.isInteger(FOLLOW_UP) || (LIVE && !RESUME))) { console.log("--follow-up K needs a job number, and --resume when live."); process.exit(1); }
const OUT_LIVE = join(REPO, "evidence", "jobs", "live-jobs.json");
if (LIVE && existsSync(OUT_LIVE) && !RESUME) { console.log("evidence/jobs/live-jobs.json exists: pass --resume to carry on from it."); process.exit(1); }
const prior = RESUME && existsSync(OUT_LIVE) ? JSON.parse(readFileSync(OUT_LIVE, "utf8")) : null;
const meter = new PlanMeter({}, undefined, prior?.calls ?? {});
const guard = new WordsGuard();
let t: MekoTransport & { close?: () => Promise<void> };
let clock: Clock = realClock;
let dp = B1;
let count: (calls: Record<string, number>) => Promise<unknown> = async () => undefined;
let closeCount = async () => {};
let signingKey: ReturnType<typeof createPrivateKey> | null = null;
let fakeServer: import("../packages/core/src/index.ts").FakeMeko | null = null;

if (LIVE) {
  const { countOnProduction, closeProductionCount, productionUrl } = await import("../apps/web/lib/store/count.ts");
  if (!productionUrl()) { console.log("No .env.live: the calls could not be counted, so nothing was run."); process.exit(1); }
  if (existsSync(join(REPO, ".env"))) process.loadEnvFile(join(REPO, ".env"));
  const key = process.env["MEKO_API_KEY"];
  if (!key) { console.log("MEKO_API_KEY is not in .env."); process.exit(1); }
  t = new McpTransport({ apiKey: key });
  count = (calls) => countOnProduction(calls, "script");
  closeCount = closeProductionCount;
  signingKey = createPrivateKey(readFileSync(join(REPO, ".keys", "unsay-signing.pem"), "utf8"));
} else {
  const { FakeMeko } = await import("../packages/core/src/index.ts");
  const fake = new FakeMeko();
  fakeServer = fake;
  const owner = fake.account("owner");
  t = owner.transport;
  clock = { sleep: async (ms) => fake.advance(ms), now: () => fake.now };
  const w0 = new MekoWriter(t, new WordsGuard(), new UsageMeter());
  dp = val(await w0.datapackCreate("unsay-phase0b-b1", "fake")).datapack_id;
  val(await w0.setConversationSearchOptOut(dp, true));
  for (let i = 0; i < 3; i++) val(await w0.memoryAdd(dp, "writer", `Harmless kept note number ${i + 1} about the allotment rota`));
  fake.advance(12_000);
}
if (FAULT === "count") count = async () => { throw Object.assign(new Error("unreachable"), { code: "ENOTFOUND" }); };
const r = new MekoReader(t, guard, meter);
const w = new MekoWriter(t, guard, meter);

const PLACES = ["Alder Quay", "Brackenfield", "Cobble Lane", "Dunmore", "Elmstead", "Foxhollow", "Greywater", "Hartwell", "Ivybridge", "Kestrel Point", "Larkspur", "Marlow Row"];
const THINGS = [["side gate code", "depot"], ["locker combination", "rowing club"], ["alarm code", "community hall"], ["key safe code", "allotments"], ["door code", "print workshop"], ["padlock code", "boat shed"]];
const pick = <T,>(a: T[]) => a[randomBytes(1)[0]! % a.length]!;
const code = () => { const a = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; const p = () => Array.from(randomBytes(3), (b) => a[b % a.length]).join(""); return `${p()}-${p()}${pick([...a])}`; };

async function memories(): Promise<{ id: string; data: string }[]> {
  const out: { id: string; data: string }[] = [];
  for (let page = 1; ; page++) {
    const res = await r.memoryPage(dp, page, 100);
    if (!res.ok) throw new Error(`memory_get_all: ${res.error.code}`);
    out.push(...res.value.rows.map((m) => ({ id: m.id, data: m.data })));
    if (page >= res.value.total_pages || res.value.rows.length === 0) return out;
  }
}

type JobRecord = Record<string, unknown>;
const jobs: JobRecord[] = prior?.jobs ?? [];
const out = LIVE ? OUT_LIVE : (flag("out") ?? join(REPO, "..", "live-jobs-fake.json"));
const startedRun: string = prior?.started ?? new Date().toISOString();
const resumes: string[] = [...(prior?.resumed ?? []), ...(prior ? [new Date().toISOString()] : [])];
let stop: string | null = null;
const save = () => {
  mkdirSync(dirname(out), { recursive: true });
  const results: Record<string, number> = {};
  for (const j of jobs) { const k = String(j["result"] ?? "in_progress"); results[k] = (results[k] ?? 0) + 1; }
  writeFileSync(out, JSON.stringify({
    plan: "docs/LIVE_JOBS_PLAN.md", mode: LIVE ? "live" : "fake", datapack: LIVE ? "unsay-phase0b-b1" : "fake", datapack_id: LIVE ? B1 : null,
    started: startedRun, ended: new Date().toISOString(), jobs_asked: N, jobs_run: jobs.length, stopped: stop, results,
    resumed: resumes, limits: LIMITS, used: meter.used(), calls: { ...meter.counts }, counted_on_production: { ...counted },
    note: "Each fact's code is not recorded anywhere: only counts, keys, outcomes and receipts.", jobs,
  }, null, 1) + "\n");
};

let counted: Record<string, number> = prior?.counted_on_production ?? {};
/** Adds the calls not yet counted to the production tally, retrying; false if it cannot be reached. */
const countNow = async (): Promise<boolean> => {
  const now = { ...meter.counts };
  const delta = Object.fromEntries(Object.entries(now).map(([k, v]) => [k, v - (counted[k] ?? 0)]).filter(([, v]) => (v as number) > 0));
  if (!Object.keys(delta).length) return true;
  for (const wait of [0, 2_000, 5_000, 15_000, 30_000, 60_000]) {
    await new Promise((res) => setTimeout(res, LIVE ? wait : 0));
    try { await count(delta); counted = now; return true; } catch (e) {
      console.log(`Counting on production failed (${(e as { code?: string }).code ?? "error"}); retrying.`);
    }
  }
  return false;
};

const CODE = /[A-Z0-9]{3}-[A-Z0-9]{4}/;
const FACT = /the (.+) is ([A-Z0-9]{3}-[A-Z0-9]{4})\./;
const finished = (j: JobRecord) => j["result"] !== undefined && j["result"] !== "error";

/** Finds the fact, cleans it in place, checks it, and records it all in rec. The guard is armed with the code throughout. */
async function cleanAndCheck(rec: JobRecord, k: number, label: string, value: string, conv: string | null, seed: string | undefined, chain?: { kind: "follow_up"; previous: SignedReceipt }) {
  const m = new Matcher(value);
  guard.arm(value);
  const kept = (await memories()).filter((x) => !m.test(x.data)).map((x) => x.id);
  const inv = await find(r, { datapackId: dp, label, matcher: m });
  const counts: Record<string, number> = {};
  for (const c of inv.copies) counts[c.store] = (counts[c.store] ?? 0) + 1;
  const run = JobRunner.open(new MemoryJobStore(), { id: `live-${k}`, kind: "quick", datapackId: dp, approved: inv.copies.map((c) => c.key) }, clock);
  const outcomes = await quickRoute(w, run, inv, m, { seedFor: (c) => (c === conv ? seed : undefined), extractionWaitMs: 20_000 });
  const report = await check(r, { datapackId: dp, label, matcher: m, helpers: checkerHelpers(w, clock), now: () => clock.now() });
  if (FAULT === "lose" && k === 2) val(await w.memoryDelete(dp, kept[0]!, "writer"));
  if (FAULT === "wrong-gone" && k === 2) { guard.disarm(); val(await w.memoryAdd(dp, "writer", `Reminder: the ${label} is ${value}.`)); guard.arm(value); }
  const reread = await find(r, { datapackId: dp, label, matcher: m, searches: false });
  const left = new Set((await memories()).map((x) => x.id));
  const lost = kept.filter((id) => !left.has(id));
  const receipt = buildReceipt({
    ...(chain ? { kind: chain.kind, previous: chain.previous } : {}),
    jobId: `live-${k}-${String(rec["seed"] ?? "").slice(-6)}`, route: "clean_in_place", startedAt: rec["started"] as string, endedAt: new Date().toISOString(), datapackId: dp,
    countsBefore: counts, actions: outcomes.map((x) => ({ key: x.key, store: x.store, tool: x.action, result: x.outcome, at: new Date().toISOString(), error: x.error })), report,
  });
  Object.assign(rec, {
    planted: { conversation_messages: 1 }, found: counts, copies_found: inv.copies.length,
    removed: outcomes.filter((x) => x.outcome === "removed" || x.outcome === "cleaned").length, outcomes: outcomes.map((x) => ({ key: x.key, store: x.store, outcome: x.outcome, ...(x.error ? { error: x.error } : {}) })),
    memories_without_the_code_before: kept.length, memories_lost: lost.length, still_listed_after: reread.copies.length,
    result: report.overall, receipt: signingKey ? signReceipt(receipt, signingKey) : receipt,
  });
  delete rec["error"]; delete rec["error_meko"];
  if (report.overall === "gone" && reread.copies.length > 0) stop = `wrong Gone in job ${k}: the code was still listed after the Checker said Gone`;
  if (lost.length > 0) stop = `lost memory in job ${k}: ${lost.length} memor${lost.length === 1 ? "y" : "ies"} without the code disappeared`;
}

/** Runs body as job k: its calls, time, counting on production, saving, and the stop on an error. */
async function asJob(k: number, rec: JobRecord, body: () => Promise<void>) {
  const at0 = Date.now(), before = { ...meter.counts };
  try { await body(); } catch (e) {
    rec["result"] = "error";
    const mask = (t: string) => t.replace(new RegExp(CODE.source, "g"), "[code]");
    rec["error"] = e instanceof BudgetExceeded ? e.message : mask(String((e as Error).message));
    if (e instanceof MekoFailed) rec["error_meko"] = { code: e.meko.code, ...(e.meko.detail ? { detail: mask(e.meko.detail) } : {}) };
    stop = `job ${k} stopped: ${rec["error"]}`;
  } finally {
    guard.disarm();
    const spent = Object.fromEntries(Object.entries(meter.counts).map(([kk, v]) => [kk, v - (before[kk] ?? 0)]).filter(([, v]) => (v as number) > 0));
    const key = rec["interrupted"] ? "recovery_calls" : "calls";
    Object.assign(rec, { [rec["interrupted"] ? "recovery_seconds" : "seconds"]: Math.round((Date.now() - at0) / 100) / 10, [key]: spent });
    if (!(await countNow())) stop = `the production tally could not be reached after job ${k}: its calls are recorded here as not yet counted`;
    save();
    const u2 = meter.used();
    console.log(`job ${k}${rec["interrupted"] ? " (interrupted, recovered)" : ""}: ${rec["result"]}, ${rec["copies_found"] ?? "?"} found, ${rec["memories_lost"] ?? "?"} memories lost; so far ${u2.memorySearches} memory searches, ${u2.kbSearches} knowledge searches, ${u2.turns} turns`);
  }
}

/**
 * Before any new job: a job that stopped partway (no result, or an error) may have left its fact
 * saved. Its conversation ("Live job k", by this script's agent) is found by listing, the label and
 * code are read back from the message (into memory only), and the fact is cleaned and checked.
 * A job missing from the file (the process was killed before it saved) is found the same way.
 */
async function recoverInterrupted() {
  const convs: { id: string; title: string }[] = [];
  for (let offset = 0; ; offset += 100) {
    const page = val(await r.conversationList(dp, { agentId: AGENT, limit: 100, offset }));
    convs.push(...page.conversations.map((c) => ({ id: c.id, title: c.title ?? "" })));
    if (!page.has_more || page.conversations.length === 0) break;
  }
  const byJob = new Map<number, string>();
  for (const c of convs) { const n = /^Live job (\d+)$/.exec(c.title); if (n) byJob.set(Number(n[1]), c.id); }
  const todo = new Set<number>([...jobs.filter((j) => !finished(j)).map((j) => Number(j["job"]))]);
  for (const n of byJob.keys()) if (!jobs.some((j) => Number(j["job"]) === n)) todo.add(n);
  for (const k of [...todo].sort((x, y) => x - y)) {
    if (stop) return;
    let rec = jobs.find((j) => Number(j["job"]) === k);
    if (!rec) { rec = { job: k, started: null, note: "missing from the file: the process stopped before saving it" }; jobs.push(rec); jobs.sort((x, y) => Number(x["job"]) - Number(y["job"])); }
    rec["interrupted"] = true;
    rec["first_error"] = rec["error"] ?? null;
    const conv = byJob.get(k) ?? (rec["conversation_id"] as string | undefined) ?? null;
    await asJob(k, rec, async () => {
      let label = rec!["label"] as string | undefined, value: string | undefined;
      if (conv) {
        const got = await r.conversationGet(dp, conv, AGENT);
        if (got.ok) for (const msg of got.value.messages) { const f = FACT.exec(msg.input); if (f) { label = f[1]; value = f[2]; } }
      }
      if (!value && label) for (const x of await memories()) { if (x.data.toLowerCase().includes(label.toLowerCase())) { const c = CODE.exec(x.data); if (c) value = c[0]; } }
      if (!value || !label) { rec!["result"] = "nothing_left"; rec!["note_recovery"] = "No conversation or memory with this job's fact was listed: nothing was left to clean."; return; }
      rec!["recovered_at"] = new Date().toISOString();
      await cleanAndCheck(rec!, k, label, value, conv, rec!["seed"] as string | undefined);
    });
  }
}

async function followUp(k: number) {
  const rec = jobs.find((j) => Number(j["job"]) === k);
  if (!rec || !finished(rec) || !rec["receipt"]) { stop = `follow-up: job ${k} has no finished result to follow`; return; }
  const u = meter.used();
  if (u.memorySearches + 2 * PER_JOB.memorySearches > LIMITS.memorySearches || u.kbSearches + 2 * PER_JOB.kbSearches > LIMITS.kbSearches || u.turns + 2 * PER_JOB.turns > LIMITS.turns) {
    stop = `follow-up of job ${k} not started: it might not fit under the stop limits`; return;
  }
  const chain = rec["follow_ups"] as JobRecord[] | undefined;
  const prev = (chain?.length ? chain.at(-1)!["receipt"] : rec["receipt"]) as SignedReceipt;
  const fu: JobRecord = { follow_up: (chain?.length ?? 0) + 1, kind: "follow_up", started: new Date().toISOString(), seed: rec["seed"], first_result: rec["result"] };
  rec["follow_ups"] = [...(chain ?? []), fu];
  save();
  await asJob(k, fu, async () => {
    const conv = rec["conversation_id"] as string;
    let label: string | undefined, value: string | undefined;
    const got = await r.conversationGet(dp, conv, AGENT);
    if (!got.ok) throw new MekoFailed(got.error);
    for (const msg of got.value.messages) { const f = FACT.exec(msg.input); if (f) { label = f[1]; value = f[2]; } }
    if (!value || !label) { fu["result"] = "nothing_left"; fu["note"] = "The job's conversation no longer holds its fact: nothing was left to clean."; return; }
    await cleanAndCheck(fu, k, label, value, conv, rec["seed"] as string, { kind: "follow_up", previous: prev });
  });
}

async function newJobs() {
  // N jobs that saved a fact: one that stopped before saving (nothing_left) does not count as one of them.
  const withFact = () => jobs.filter((j) => j["result"] !== "nothing_left").length;
  for (let k = Math.max(0, ...jobs.map((j) => Number(j["job"]))) + 1; withFact() < N && !stop; k++) {
    const u = meter.used();
    if (u.memorySearches + 2 * PER_JOB.memorySearches > LIMITS.memorySearches || u.kbSearches + 2 * PER_JOB.kbSearches > LIMITS.kbSearches || u.turns + 2 * PER_JOB.turns > LIMITS.turns) {
      stop = `not started: job ${k} might not fit under the stop limits`; break;
    }
    const [thing, kind] = pick(THINGS);
    const label = `${thing} at the ${pick(PLACES)} ${kind}`;
    const value = code();
    const seed = `unsay-job-${randomBytes(6).toString("hex")}`;
    const rec: JobRecord = { job: k, started: new Date().toISOString(), label, seed };
    jobs.push(rec);
    await asJob(k, rec, async () => {
      const conv = val(await w.conversationCreate(dp, AGENT, `Live job ${k}`)).id;
      rec["conversation_id"] = conv;
      save(); // so a stop from here on can be found and recovered
      if (FAULT === "crash" && k === 2) throw new Error("fault: stopped after creating the conversation");
      let saved = false;
      for (let tr = 0; tr < 3 && !saved; tr++) {
        const res = await w.addMessage(dp, conv, AGENT, seed, `Note for the team: the ${label} is ${value}.`, `Noted. The ${label} is ${value}.`);
        saved = res.ok;
        if (!res.ok && res.error.code !== "not_found") throw new MekoFailed(res.error);
        if (!saved) await clock.sleep(5_000 * (tr + 1));
      }
      if (!saved) throw new Error("the fact was not saved");
      if (FAULT === "crash-after-save" && k === 2) throw new Error("fault: stopped after saving the fact");
      await clock.sleep(20_000); // extraction
      // Fake only: the clean's save answers an error, as job 38's did live.
      if (FAULT === "clean-fail" && k === 2) fakeServer!.faults.failOverwrite = { code: "INTERNAL_ERROR", detail: `Could not save the message (the ${label} is ${value}).`, times: 1 };
      await cleanAndCheck(rec, k, label, value, conv, seed);
    });
  }
}

try {
  if (!(await countNow())) stop = "the production tally could not be reached, so nothing was run";
  if (!stop && RESUME) await recoverInterrupted();
  if (LIVE && !stop && FOLLOW_UP !== null) await followUp(FOLLOW_UP);
  await newJobs();
  // Fake mode: the jobs are made in this process, so the follow-up comes after them.
  if (!LIVE && !stop && FOLLOW_UP !== null) await followUp(FOLLOW_UP);
  // Fake mode only: after a --fault crash, recover in the same process (the fake server lives in memory).
  if (!LIVE && FAULT?.startsWith("crash") && stop?.includes("fault")) { console.log(`Stopped: ${stop}. Recovering, as --resume would.`); stop = null; await recoverInterrupted(); await newJobs(); }
} finally {
  await countNow().catch(() => false);
  save();
  await closeCount().catch(() => undefined);
  await t.close?.().catch(() => undefined);
}
console.log(stop ? `Stopped: ${stop}` : `Done: ${jobs.length} jobs.`);
console.log(`Results in ${out}`);
