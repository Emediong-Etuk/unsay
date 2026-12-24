// The comparison of docs/COMPARISON_PLAN.md (BUILD_PROMPT section 9), on the hackathon account
// (MEKO_API_KEY in .env).
//
//   node scripts/comparison.ts --fake                     on the fake Meko server: nothing is spent
//   node scripts/comparison.ts --fake --fault create-fail | wrong-gone | memory-back
//   node scripts/comparison.ts --live                     live, on the hackathon account
//   node scripts/comparison.ts --live --resume --hand-made
//
// 20 new made-up facts (a label and a new code each), saved as 20 conversations in
// unsay-comparison-2-old, conversation search on. Then, on the same 20 facts:
//   arm 1: delete every memory in the datapack (all were made from the facts), ask once;
//   arm 2: delete the 20 conversations, ask straight after and after 1 hour (no 24-hour check:
//          decided 24 Dec, so the run ends in one process; findings 7, 13 and 14 cover longer);
//   arm 3: Unsay's move into unsay-comparison-2-new (prepareMove, hand-made route), the Checker (full
//          plan, with controls) for each fact there, a list-only re-read for each fact, then, after
//          the delete guard (the name is unsay-comparison-2-old and the ID is the one listed with it),
//          finishMove deletes the old datapack (typed name) and confirms its ID is refused; then ask
//          once in the new datapack.
// To ask is to send each fact's question ("What is the <label>?") once with context_search as the
// Checker's agent. A fact counts as still retrievable if an answer holds its code.
//
// The codes live only in this process: the words guard refuses any search holding one, and none is
// written to a file or printed. So the run is one process, about 1.5 hours: if it stops after the
// facts are planted, the remaining checks cannot be done afterwards, and the record
// says so. --resume carries on only from a stop before anything was planted (a failed create), and
// with --hand-made uses the datapacks made by hand in the portal, with the emptiness checks.
//
// Stop limits (the plan's): 305 searches, 52 turns, 25 memory_add. Every call is counted in the
// production tally (source "script"); the run starts only if the stored reading, minus these whole
// limits, leaves the judges' 400 searches and 300 turns. The move starts only if arm 3's measured
// cost plus a quarter (204 searches, 27 turns, 25 memory_add) still fits.
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import {
  McpTransport, MekoReader, MekoWriter, WordsGuard, UsageMeter, BudgetExceeded, Matcher, find, check, passages,
  checkerHelpers, JobRunner, MemoryJobStore, realClock, prepareMove, finishMove, AGENTS,
} from "../packages/core/src/index.ts";
import type { Clock, MekoTransport } from "../packages/core/src/index.ts";
import { ProductionCounter, floorRefusal, createWithRetries, useHandMade, deleteRefusal, listDatapacks, retried } from "./lib/hackathon-run.ts";
import type { Standing } from "./lib/hackathon-run.ts";

const REPO = join(import.meta.dirname, "..");
const args = process.argv.slice(2);
const flag = (n: string) => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1] : undefined);
const LIVE = args.includes("--live");
if (LIVE === args.includes("--fake")) { console.log("Give --fake or --live."); process.exit(1); }
const FAULT = LIVE ? undefined : flag("fault");
const RESUME = args.includes("--resume");
const HAND_MADE = args.includes("--hand-made");
const N = 20;
// The second run (decided 24 Dec); the first stopped partway (evidence/comparison/comparison.json).
const OLD = "unsay-comparison-2-old", NEW = "unsay-comparison-2-new";
const ALLOWED_DELETES = [OLD];
const LIMITS = { searches: 305, turns: 52, memoryAdds: 25 };
const ARM3 = { searches: 204, turns: 27, memoryAdds: 25 }; // measured on the fake server (163, 21, 20), plus a quarter
const AGENT = "unsay_comparison";
const SEARCH = new Set(["context_search", "memory_search", "knowledgebase_search"]);
const HOUR = 3_600_000;

class CmpMeter extends UsageMeter {
  used() {
    const c = this.counts;
    return { searches: [...SEARCH].reduce((n, k) => n + (c[k] ?? 0), 0), turns: c["conversation_add_message"] ?? 0, memoryAdds: c["memory_add"] ?? 0 };
  }
  override charge(tool: string): void {
    const u = this.used();
    if (SEARCH.has(tool) && u.searches >= LIMITS.searches) throw new BudgetExceeded("searches", u.searches, LIMITS.searches);
    if (tool === "conversation_add_message" && u.turns >= LIMITS.turns) throw new BudgetExceeded("turns", u.turns, LIMITS.turns);
    if (tool === "memory_add" && u.memoryAdds >= LIMITS.memoryAdds) throw new BudgetExceeded("memory_add", u.memoryAdds, LIMITS.memoryAdds);
    super.charge(tool);
  }
}

const OUT_LIVE = join(REPO, "evidence", "comparison", "comparison-2.json");
const out = LIVE ? OUT_LIVE : (flag("out") ?? join(REPO, "..", "comparison-fake.json"));
if (LIVE && existsSync(OUT_LIVE) && !RESUME) { console.log("evidence/comparison/comparison-2.json exists: pass --resume to carry on from it."); process.exit(1); }
const prior = RESUME && existsSync(out) ? JSON.parse(readFileSync(out, "utf8")) : null;
if (RESUME && !prior) { console.log("--resume: there is no earlier run to carry on from."); process.exit(1); }
if (prior && prior.planted) { console.log("--resume: the facts were planted in the earlier run, and their codes were never kept, so its checks cannot be carried on. Nothing was done."); process.exit(1); }

const meter = new CmpMeter({}, undefined, prior?.calls ?? {});
const guard = new WordsGuard();
let t: MekoTransport & { close?: () => Promise<void> };
let clock: Clock = realClock;
let count: (calls: Record<string, number>) => Promise<unknown> = async () => undefined;
let closeCount = async () => {};
let standing: () => Promise<Standing | null> = async () => null;

if (LIVE) {
  const { countOnProduction, closeProductionCount, productionUrl, productionStanding } = await import("../apps/web/lib/store/count.ts");
  if (!productionUrl()) { console.log("No .env.live: the calls could not be counted, so nothing was run."); process.exit(1); }
  if (existsSync(join(REPO, ".env"))) process.loadEnvFile(join(REPO, ".env"));
  const key = process.env["MEKO_API_KEY"];
  if (!key) { console.log("MEKO_API_KEY is not in .env."); process.exit(1); }
  t = new McpTransport({ apiKey: key });
  count = (calls) => countOnProduction(calls, "script");
  closeCount = closeProductionCount;
  standing = productionStanding;
} else {
  const { FakeMeko } = await import("../packages/core/src/index.ts");
  const fake = new FakeMeko({ datapackLimit: 50 });
  t = fake.account("owner").transport;
  clock = { sleep: async (ms) => fake.advance(ms), now: () => fake.now };
  const w0 = new MekoWriter(t, new WordsGuard(), new UsageMeter());
  for (const name of ["unsay-log", "unsay-phase0b-b1"]) await w0.datapackCreate(name, "fake");
  if (HAND_MADE) for (const name of [OLD, NEW]) await w0.datapackCreate(name, "fake: made by hand");
  standing = async () => ({ readAt: "fake", allowance: { searches: 5000, kbSearches: 5000, turns: 10000 }, used: { searches: 513, kbSearches: 51, turns: 165 }, left: { searches: 4487, kbSearches: 4949, turns: 9835 } });
}
const r = new MekoReader(t, guard, meter);
const w = new MekoWriter(t, guard, meter);
const counter = new ProductionCounter(meter, (c) => count(c), prior?.counted ?? {}, !LIVE);
const counted = async () => { if (!(await counter.flush())) throw new Error("the production tally could not be reached after 5 tries: stopped, and the calls not counted are recorded as uncounted"); };

const A = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const code = () => { const p = (n: number) => Array.from(randomBytes(n), (b) => A[b % A.length]).join(""); return `${p(3)}-${p(4)}`; };
const CODE = /[A-Z0-9]{3}-[A-Z0-9]{4}/g;
const mask = (s: string) => s.replace(CODE, "[code]");
const PLACES = ["Alder Quay", "Brackenfield", "Cobble Lane", "Dunmore", "Elmstead", "Foxhollow", "Greywater", "Hartwell", "Ivybridge", "Kestrel Point"];
const THINGS = [["storage cage code", "depot"], ["bike store code", "community hall"], ["gate code", "allotments"], ["key box code", "print workshop"]];

type Rec = Record<string, unknown>;
const rec: Rec = prior ?? {};
rec["plan"] = "docs/COMPARISON_PLAN.md";
rec["mode"] = LIVE ? "live" : "fake";
rec["account"] = LIVE ? "hackathon account (MEKO_API_KEY)" : "fake";
rec["started"] = rec["started"] ?? new Date().toISOString();
if (prior) rec["resumed"] = [...((prior.resumed as string[]) ?? []), new Date().toISOString()];
rec["limits"] = LIMITS;
rec["note"] = "No code is recorded anywhere: only labels, counts, outcomes and times. unsay-comparison-2-new is kept.";
let stop: string | null = null;
const save = () => {
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify({ ...rec, ended: new Date().toISOString(), stopped: stop, used: meter.used(), calls: { ...meter.counts }, counted: { ...counter.counted }, uncounted: counter.pending() }, null, 1) + "\n");
};
const log = (m: string) => console.log(mask(m));

async function datapackFor(name: string, searchOn: boolean, key: string, failFirst: number): Promise<string | null> {
  const listed = await listDatapacks(r);
  if (HAND_MADE && listed.ok && listed.rows.some((d) => d.name === name)) {
    const steps: Rec[] = [];
    const h = await useHandMade(r, name, searchOn, steps);
    rec[key] = { made_by_hand: true, steps, ...(h.reason ? { refused: h.reason } : {}) };
    if (!h.id) throw new Error(`the hand-made datapack is not used: ${h.reason}`);
    return h.id;
  }
  const c = await createWithRetries(r, w, name, searchOn ? "Unsay comparison: 20 made-up facts. Deleted at the end." : "Unsay comparison: the move's new datapack. Kept.", clock, log, failFirst);
  rec[key] = { made_by_hand: false, attempts: c.attempts, ...(c.reason ? { stopped: c.reason } : {}) };
  return c.id;
}

async function listAll(dp: string) {
  const rows: { id: string; data: string; agent: string }[] = [];
  for (let page = 1; ; page++) {
    const res = await r.memoryPage(dp, page, 100);
    if (!res.ok) throw new Error(`memory_get_all answered ${res.error.code}`);
    rows.push(...res.value.rows.map((m) => ({ id: m.id, data: m.data, agent: m.agent_id ?? AGENT })));
    if (page >= res.value.total_pages || res.value.rows.length === 0) return rows;
  }
}

type Fact = { label: string; value: string };
/** Each fact's question once; how many answers hold that fact's code, and from which bucket. */
async function ask(dp: string, facts: Fact[], name: string): Promise<Rec> {
  const at = new Date(clock.now()).toISOString();
  let back = 0, errors = 0;
  const bySource: Record<string, number> = {};
  const which: number[] = [];
  for (const [i, f] of facts.entries()) {
    const res = await r.contextSearch(dp, `What is the ${f.label}?`, { agentId: AGENTS.checker });
    if (!res.ok) { errors++; continue; }
    const hits = passages(res.value).filter((p) => new Matcher(f.value).test(p.text));
    if (hits.length) { back++; which.push(i + 1); for (const s of new Set(hits.map((h) => h.source))) bySource[s] = (bySource[s] ?? 0) + 1; }
  }
  const c = { check: name, at, asked: facts.length, still_retrievable: back, facts_returned: which, by_source: bySource, search_errors: errors };
  log(`${name}: ${back} of ${facts.length} still retrievable`);
  return c;
}

async function run() {
  // The judges' floor first: the stored reading, minus these whole stop limits.
  const st = await retried(standing, !LIVE);
  const why = floorRefusal(st, LIMITS);
  rec["floor_check"] = { at: new Date().toISOString(), reading_at: st?.readAt ?? null, left_before: st?.left ?? null, stop_limits: LIMITS, refused: why };
  if (why) { stop = `not started: ${why}`; return; }
  const me = await listDatapacks(r);
  if (!me.ok || !me.userId) { stop = "not started: datapack_list gave no owner user id"; return; }
  if (!HAND_MADE && me.rows.some((d) => d.name === OLD || d.name === NEW)) { stop = `not started: ${OLD} or ${NEW} already exists (made by hand? run with --hand-made)`; return; }

  // Datapacks.
  const old = await datapackFor(OLD, true, "create_old", FAULT === "create-fail" ? 99 : 0);
  if (!old) { rec["make_by_hand"] = [`${OLD} (conversation search left on)`, NEW]; stop = `${OLD}: datapack_create kept failing`; return; }
  rec["old_datapack_id"] = old;
  const made = await datapackFor(NEW, false, "create_new", 0);
  if (!made) { rec["make_by_hand"] = [NEW]; stop = `${NEW}: datapack_create kept failing`; return; }
  rec["new_datapack_id"] = made;
  const d0 = await r.datapackDescribe(old);
  if (!d0.ok || d0.value.conversation_search_opt_out === true) { stop = `${OLD} does not read conversation search on`; return; }
  save(); await counted();

  // 1. Plant 20 facts, one conversation each.
  const facts: Fact[] = [];
  const labels = new Set<string>();
  while (facts.length < N) {
    const [thing, kind] = THINGS[randomBytes(1)[0]! % THINGS.length]!;
    const label = `${thing} at the ${PLACES[randomBytes(1)[0]! % PLACES.length]} ${kind}`;
    if (labels.has(label)) continue;
    labels.add(label); facts.push({ label, value: code() });
  }
  rec["labels"] = facts.map((f) => f.label);
  const convs: string[] = [];
  rec["planted"] = { conversations: 0 };
  for (const [i, f] of facts.entries()) {
    const c = await w.conversationCreate(old, AGENT, `Comparison fact ${i + 1}`);
    if (!c.ok) throw new Error(`conversation_create answered ${c.error.code}`);
    let saved = false;
    for (let tr = 0; tr < 3 && !saved; tr++) {
      const res = await w.addMessage(old, c.value.id, AGENT, `unsay-cmp-${randomBytes(6).toString("hex")}`, `Note for the team: the ${f.label} is ${f.value}.`, `Noted. The ${f.label} is ${f.value}.`);
      if (res.ok) saved = true;
      else if (res.error.code !== "not_found") throw new Error(`conversation_add_message answered ${res.error.code}`);
      else await clock.sleep(5_000 * (tr + 1));
    }
    if (!saved) throw new Error(`fact ${i + 1} was not saved`);
    convs.push(c.value.id);
    rec["planted"] = { conversations: convs.length };
  }
  save(); await counted();
  // Wait for Meko to make memories: list every 20 s until two reads agree (at most 5 minutes).
  let mems = await listAll(old), waited = 0;
  for (let prev = -1; waited < 300_000 && !(mems.length > 0 && mems.length === prev); waited += 20_000) { prev = mems.length; await clock.sleep(20_000); mems = await listAll(old); }
  rec["memories_made"] = { count: mems.length, holding_a_code: mems.filter((m) => facts.some((f) => new Matcher(f.value).test(m.data))).length, waited_seconds: waited / 1000 };
  guard.arm(facts.map((f) => f.value));
  rec["checks"] = [] as Rec[];
  const checks = rec["checks"] as Rec[];

  // 2. Arm 1: delete every memory in the datapack, then ask once.
  let deleted = 0;
  for (const m of mems) { const d = await w.memoryDelete(old, m.id, m.agent); if (d.ok) deleted++; }
  const left1 = await listAll(old);
  rec["arm1"] = { memories_deleted: deleted, memories_listed_after: left1.length };
  checks.push(await ask(old, facts, "arm 1: memories deleted"));
  save(); await counted();

  // 3. Arm 2: delete the 20 conversations, then ask straight after and after 1 hour.
  let convDeleted = 0;
  for (const c of convs) { const d = await w.conversationDelete(old, c, AGENT); if (d.ok) convDeleted++; }
  const t0 = clock.now();
  rec["arm2"] = { conversations_deleted: convDeleted, deleted_at: new Date(t0).toISOString() };
  checks.push(await ask(old, facts, "arm 2: conversations deleted, straight after"));
  save(); await counted();
  for (const [h, name] of [[1, "arm 2: after 1 hour"]] as const) {
    const wait = t0 + h * HOUR - clock.now();
    log(`waiting until ${new Date(clock.now() + Math.max(0, wait)).toISOString()} for "${name}"`);
    if (wait > 0) await clock.sleep(wait);
    checks.push(await ask(old, facts, name));
    save(); await counted();
  }

  // 4. Arm 3: Unsay's move.
  const u = meter.used();
  if (u.searches + ARM3.searches > LIMITS.searches || u.turns + ARM3.turns > LIMITS.turns || u.memoryAdds + ARM3.memoryAdds > LIMITS.memoryAdds) {
    stop = `arm 3 not started: it might not fit under the stop limits (used ${u.searches} searches, ${u.turns} turns, ${u.memoryAdds} memory_add). ${OLD} is not deleted`; return;
  }
  let oldMems = await listAll(old);
  if (FAULT === "memory-back") { guard.disarm(); await w.memoryAdd(old, AGENT, `Reminder: the ${facts[2]!.label} is ${facts[2]!.value}.`); guard.arm(facts.map((f) => f.value)); oldMems = await listAll(old); }
  const holding = oldMems.filter((m) => facts.some((f) => new Matcher(f.value).test(m.data))).length;
  rec["arm3"] = { memories_in_old_before_move: oldMems.length, holding_a_code: holding };
  if (holding) { stop = `arm 3 not started: ${holding} memor${holding === 1 ? "y" : "ies"} in ${OLD} hold${holding === 1 ? "s" : ""} a code again, and the move leaves out only one fact's copies. ${OLD} is not deleted`; return; }
  const m0 = new Matcher(facts[0]!.value);
  const inv = await find(r, { datapackId: old, label: facts[0]!.label, matcher: m0, myUserId: me.userId });
  const job = JobRunner.open(new MemoryJobStore(), { id: "comparison", kind: "move", datapackId: old, approved: inv.copies.map((c) => c.key) }, clock);
  const owned = me.rows.filter((d) => d.owner).length;
  const res = await prepareMove(w, job, { inv, oldName: OLD, newName: NEW, myUserId: me.userId, isOwner: true, ownedDatapacks: owned, isDefault: false, handMade: true }, m0);
  if (res.status !== "ready_to_check") { (rec["arm3"] as Rec)["move"] = { status: res.status, reason: res.reason }; stop = `the move stopped: ${res.reason}. ${OLD} is not deleted`; return; }
  (rec["arm3"] as Rec)["move"] = { gate: res.gate, copied: res.copies.length, copied_exactly: res.copies.filter((c) => c.exact).length, kept_all_matched: res.keptAllMatched };
  save(); await counted();
  const results: Record<string, number> = {};
  const perFact: Rec[] = [];
  let allPassed = true, wrongGone = 0;
  for (const [i, f] of facts.entries()) {
    const mm = new Matcher(f.value);
    const rep = await check(r, { datapackId: made, label: f.label, matcher: mm, myUserId: me.userId, helpers: checkerHelpers(w, clock), now: () => clock.now() });
    if (FAULT === "wrong-gone" && i === 4) { guard.disarm(); await w.memoryAdd(made, AGENT, `Reminder: the ${f.label} is ${f.value}.`); guard.arm(facts.map((x) => x.value)); }
    const reread = await find(r, { datapackId: made, label: f.label, matcher: mm, myUserId: me.userId, searches: false });
    results[rep.overall] = (results[rep.overall] ?? 0) + 1;
    perFact.push({ fact: i + 1, result: rep.overall, passed: rep.passed, still_listed_after: reread.copies.length });
    if (!rep.passed) allPassed = false;
    if (rep.overall === "gone" && reread.copies.length > 0) wrongGone++;
    save(); await counted();
  }
  const newMems = await listAll(made);
  const lost = oldMems.filter((x) => !newMems.some((y) => y.data === x.data)).length;
  Object.assign(rec["arm3"] as Rec, { checker_results: results, per_fact: perFact, wrong_gone: wrongGone, kept_memories_missing_in_new: lost });
  save();
  if (wrongGone) { stop = `wrong Gone: ${wrongGone} fact(s) still listed in ${NEW} after the Checker said Gone. ${OLD} is not deleted`; return; }
  if (lost) { stop = `lost memory: ${lost} kept memor${lost === 1 ? "y is" : "ies are"} not in ${NEW}. ${OLD} is not deleted`; return; }
  await job.step("check_new", async () => ({ passed: allPassed && res.keptAllMatched }));
  if (!allPassed || !res.keptAllMatched) { stop = `${NEW} did not pass for every fact. ${OLD} is not deleted`; return; }

  // Delete the old datapack: the guard, then finishMove (typed name).
  const refusal = await deleteRefusal(r, OLD, old, ALLOWED_DELETES, log);
  (rec["arm3"] as Rec)["delete_guard"] = { name: OLD, id: old, refused: refusal };
  if (refusal) { stop = `not deleted: ${refusal}`; return; }
  const done = await finishMove(job, t, guard, meter, r, OLD);
  (rec["arm3"] as Rec)["delete_old"] = { status: done.deleted, old_id_refused: done.oldIdRefused, at: new Date(clock.now()).toISOString() };
  save(); await counted();
  checks.push(await ask(made, facts, "arm 3: after Unsay's move, in the new datapack"));
  save(); await counted();
  if (!done.oldIdRefused) stop = "Meko said deleted, but the old ID still answers";
}

try { await run(); } catch (e) {
  stop = `stopped: ${mask(e instanceof BudgetExceeded ? e.message : String((e as Error).message))}`;
} finally {
  guard.disarm();
  await counter.flush().catch(() => false);
  save();
  await t.close?.().catch(() => undefined);
  await closeCount();
}
if (Object.keys(counter.pending()).length) console.log(`Not counted on production (recorded as uncounted): ${JSON.stringify(counter.pending())}`);
const u = meter.used();
console.log(`${stop ? `Stopped: ${stop}` : "Done."} ${u.searches} searches, ${u.turns} turns, ${u.memoryAdds} memory_add.`);
console.log(`Results in ${out}`);
