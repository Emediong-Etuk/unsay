// The live moves of docs/LIVE_MOVES_PLAN.md, on the hackathon account (MEKO_API_KEY in .env).
//
//   node scripts/live-moves.ts --fake 3                  on the fake Meko server: nothing is spent
//   node scripts/live-moves.ts --fake 3 --fault create-fail | create-retry | wrong-gone | not-there
//   node scripts/live-moves.ts --live 3                  live, on the hackathon account
//   node scripts/live-moves.ts --live 3 --resume [--hand-made]
//
// One move: create unsay-move-N-old (conversation search left on); plant 1 conversation with the
// target fact, 1 with a kept fact and 6 harmless kept memories; the Checker on the old datapack must
// say Still there; the runner creates unsay-move-N-new, and prepareMove uses it as a hand-made one
// (empty, search switched off and read back, test message marked skipped, a search that does not
// return it) and copies the kept memories exactly; the Checker on the new datapack must pass; a
// list-only re-read of the new datapack must find no copy; then, after the delete guard (the name
// is one of unsay-move-1-old, -2-old, -3-old and the ID is the one listed with it), finishMove
// deletes the old datapack (typed name) and confirms its ID is refused. The 3 new datapacks stay.
//
// Creating (scripts/lib/hackathon-run.ts): list before each datapack_create and after each failure,
// retry at most 3 times (1, 5, 15 minutes). If it still fails, the run stops and names the datapacks
// to make by hand; --resume --hand-made then uses those (each must be the only one with its name,
// owned and empty; an old one must read search on) and skips the moves already done.
//
// Stop limits (the plan's): 75 searches, 21 turns, 50 memory_add. The meter refuses the call that
// would go over, and a move starts only if one move's estimate plus a quarter (25 searches, 7 turns,
// 17 memory_add) still fits. Every call is counted in the production tally (source "script"), and
// the run starts only if the stored reading, minus these whole limits, leaves the judges' 400
// searches and 300 turns. A count that fails 5 times stops the run at the next step.
//
// The target code lives only in this process: the words guard refuses any search with it, and it is
// never written to a file or printed.
import { randomBytes, createPrivateKey } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { ProductionCounter, floorRefusal, createWithRetries, useHandMade, deleteRefusal, listDatapacks, retried } from "./lib/hackathon-run.ts";
import type { Standing } from "./lib/hackathon-run.ts";
import {
  McpTransport, MekoReader, MekoWriter, WordsGuard, UsageMeter, BudgetExceeded, Matcher, find, check,
  checkerHelpers, JobRunner, MemoryJobStore, buildReceipt, signReceipt, realClock, prepareMove, finishMove,
} from "../packages/core/src/index.ts";
import type { Clock, MekoTransport, Result } from "../packages/core/src/index.ts";

class MekoFailed extends Error {
  meko: { code: string; detail?: string };
  constructor(e: { code: string; detail?: string }, what = "Meko") {
    super(`${what} answered ${e.code}`);
    this.meko = e.detail ? { code: e.code, detail: e.detail.slice(0, 300) } : { code: e.code };
  }
}
const val = <T,>(x: Result<T>, what?: string): T => { if (!x.ok) throw new MekoFailed(x.error, what); return x.value; };

const REPO = join(import.meta.dirname, "..");
const args = process.argv.slice(2);
const flag = (n: string) => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1] : undefined);
const LIVE = args.includes("--live");
const N = Number(flag(LIVE ? "live" : "fake") ?? NaN);
if (!Number.isInteger(N) || N < 1 || N > 3 || LIVE === args.includes("--fake")) { console.log("Give --fake N or --live N, with N from 1 to 3."); process.exit(1); }
const FAULT = LIVE ? undefined : flag("fault");
const RESUME = args.includes("--resume");
const HAND_MADE = args.includes("--hand-made");
const ALLOWED_DELETES = ["unsay-move-1-old", "unsay-move-2-old", "unsay-move-3-old"];
const DATAPACK_LIMIT = 50; // the hackathon account's plan (Standard tier)
const LIMITS = { searches: 75, turns: 21, memoryAdds: 50 };
const RESERVE = { searches: 25, turns: 7, memoryAdds: 17 }; // one move, measured on the fake server, plus a quarter
const KEEP = 6;
const AGENT = "unsay_live_moves";
const SEARCH = new Set(["context_search", "memory_search", "knowledgebase_search"]);

class MovesMeter extends UsageMeter {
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

// The stopped run on the second account stays in evidence/moves/live-moves.json, untouched.
const OUT_LIVE = join(REPO, "evidence", "moves", "live-moves-hackathon.json");
if (LIVE && existsSync(OUT_LIVE) && !RESUME) { console.log("evidence/moves/live-moves-hackathon.json exists: pass --resume to carry on from it."); process.exit(1); }
const out = LIVE ? OUT_LIVE : (flag("out") ?? join(REPO, "..", "live-moves-fake.json"));
const prior = RESUME && existsSync(out) ? JSON.parse(readFileSync(out, "utf8")) : null;
if (RESUME && !prior) { console.log("--resume: there is no earlier run to carry on from."); process.exit(1); }
const meter = new MovesMeter({}, undefined, prior?.calls ?? {});
let count: (calls: Record<string, number>) => Promise<unknown> = async () => undefined;
let closeCount = async () => {};
let standing: () => Promise<Standing | null> = async () => null;
const guard = new WordsGuard();
let t: MekoTransport & { close?: () => Promise<void> };
let clock: Clock = realClock;
let signingKey: ReturnType<typeof createPrivateKey> | null = null;

if (LIVE) {
  if (existsSync(join(REPO, ".env"))) process.loadEnvFile(join(REPO, ".env"));
  const { countOnProduction, closeProductionCount, productionUrl, productionStanding } = await import("../apps/web/lib/store/count.ts");
  if (!productionUrl()) { console.log("No .env.live: the calls could not be counted, so nothing was run."); process.exit(1); }
  const key = process.env["MEKO_API_KEY"];
  if (!key) { console.log("MEKO_API_KEY is not in .env."); process.exit(1); }
  t = new McpTransport({ apiKey: key });
  count = (calls) => countOnProduction(calls, "script");
  closeCount = closeProductionCount;
  standing = productionStanding;
  signingKey = createPrivateKey(readFileSync(join(REPO, ".keys", "unsay-signing.pem"), "utf8"));
} else {
  const { FakeMeko } = await import("../packages/core/src/index.ts");
  const fake = new FakeMeko({ datapackLimit: DATAPACK_LIMIT });
  t = fake.account("owner").transport;
  clock = { sleep: async (ms) => fake.advance(ms), now: () => fake.now };
  const w0 = new MekoWriter(t, new WordsGuard(), new UsageMeter());
  for (const name of ["unsay-log", "unsay-phase0b-b1", "unsay-phase0b-b2-new"]) val(await w0.datapackCreate(name, "fake")); // as on the hackathon account
  if (HAND_MADE) for (let k = 1; k <= N; k++) for (const s of ["old", "new"]) val(await w0.datapackCreate(`unsay-move-${k}-${s}`, "fake: made by hand"));
  standing = async () => ({ readAt: "fake", allowance: { searches: 5000, kbSearches: 5000, turns: 10000 }, used: { searches: 459, kbSearches: 51, turns: 153 }, left: { searches: 4541, kbSearches: 4949, turns: 9847 } });
}
const r = new MekoReader(t, guard, meter);
const w = new MekoWriter(t, guard, meter);
const counter = new ProductionCounter(meter, (c) => count(c), prior?.counted ?? {}, !LIVE);
let creates = 0;
/** Counts what is pending; a count that still fails after its retries stops the run. */
async function counted() { if (!(await counter.flush())) throw new Error("the production tally could not be reached after 5 tries: stopped, and the calls not counted are recorded as uncounted"); }
/** A datapack for move k: made by hand (with --hand-made, if one with the name is listed), else created with the agreed retries. */
async function datapackFor(name: string, searchOn: boolean, rec: Rec, key: string): Promise<string> {
  const listed = await listDatapacks(r);
  if (HAND_MADE && listed.ok && listed.rows.some((d) => d.name === name)) {
    const steps: Record<string, unknown>[] = [];
    const h = await useHandMade(r, name, searchOn, steps);
    rec[key] = { made_by_hand: true, steps, ...(h.reason ? { refused: h.reason } : {}) };
    if (!h.id) throw new Error(`the hand-made datapack is not used: ${h.reason}`);
    return h.id;
  }
  const failFirst = FAULT === "create-fail" && creates >= 2 ? 99 : FAULT === "create-retry" && creates === 0 ? 2 : 0;
  creates++;
  const c = await createWithRetries(r, w, name, searchOn ? "Unsay live move: made-up facts only. Deleted by the move." : "Unsay live move: the new datapack. Kept.", clock, (m) => console.log(m), failFirst);
  rec[key] = { made_by_hand: false, attempts: c.attempts, ...(c.reason ? { stopped: c.reason } : {}) };
  if (!c.id) { needByHand = true; throw new Error(`${name}: ${c.reason}`); }
  return c.id;
}
let needByHand = false;

const PLACES = ["Alder Quay", "Brackenfield", "Cobble Lane", "Dunmore", "Foxhollow", "Greywater", "Hartwell", "Ivybridge", "Kestrel Point", "Larkspur"];
const THINGS = [["side gate code", "depot"], ["alarm code", "community hall"], ["key safe code", "allotments"], ["door code", "print workshop"], ["padlock code", "boat shed"]];
const pick = <T,>(a: T[]) => a[randomBytes(1)[0]! % a.length]!;
const code = () => { const a = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; const p = () => Array.from(randomBytes(3), (b) => a[b % a.length]).join(""); return `${p()}-${p()}${pick([...a])}`; };
const CODE = /[A-Z0-9]{3}-[A-Z0-9]{4}/g;
const mask = (s: string) => s.replace(CODE, "[code]");

type Rec = Record<string, unknown>;
const moves: Rec[] = prior?.moves ?? [];
const started: string = prior?.started ?? new Date().toISOString();
const resumes: string[] = [...(prior?.resumed ?? []), ...(prior ? [new Date().toISOString()] : [])];
let floor: Rec = prior?.floor_check ?? {};
let stop: string | null = null;
const save = () => {
  mkdirSync(dirname(out), { recursive: true });
  const results: Record<string, number> = {};
  for (const m of moves) { const k = String(m["result"] ?? "in_progress"); results[k] = (results[k] ?? 0) + 1; }
  writeFileSync(out, JSON.stringify({
    plan: "docs/LIVE_MOVES_PLAN.md", mode: LIVE ? "live" : "fake", account: LIVE ? "hackathon account (MEKO_API_KEY)" : "fake",
    started, ...(resumes.length ? { resumed: resumes } : {}), ended: new Date().toISOString(), moves_asked: N, moves_run: moves.length, stopped: stop, results,
    limits: LIMITS, used: meter.used(), calls: { ...meter.counts }, counted: { ...counter.counted }, uncounted: counter.pending(), floor_check: floor,
    note: "No target code is recorded anywhere: only counts, outcomes and receipts. The 3 new datapacks are kept.", moves,
  }, null, 1) + "\n");
};

/** Datapacks of this account: the user id of its owner rows, how many it owns, and the names. */
async function account() {
  const list = val(await r.datapackList(), "datapack_list");
  const rows = list.map((d) => d as Record<string, unknown>);
  const owned = rows.filter((d) => String(d["grant"] ?? "owner") === "owner");
  return { userId: String(owned[0]?.["user_id"] ?? ""), owned: owned.length, names: rows.map((d) => String(d["datapack_name"])) };
}

async function listMemories(dp: string) {
  const outRows: { id: string; data: string }[] = [];
  for (let page = 1; ; page++) {
    const res = val(await r.memoryPage(dp, page, 100), "memory_get_all");
    outRows.push(...res.rows.map((m) => ({ id: m.id, data: m.data })));
    if (page >= res.total_pages || res.rows.length === 0) return outRows;
  }
}

async function oneMove(k: number, rec: Rec) {
  const oldName = `unsay-move-${k}-old`, newName = `unsay-move-${k}-new`;
  // 1. Source datapack, search left on; and the new one, made now so the retries apply to it too.
  const old = await datapackFor(oldName, true, rec, "create_old");
  rec["old_datapack_id"] = old;
  save();
  const made = await datapackFor(newName, false, rec, "create_new");
  rec["new_datapack_made"] = made;
  save();
  await counted();
  const d0 = val(await r.datapackDescribe(old), "datapack_describe");
  rec["old_search_on"] = d0.conversation_search_opt_out !== true;
  if (!rec["old_search_on"]) throw new Error("the old datapack does not read conversation search on");

  // 2. Plant: 1 target conversation, 1 kept conversation, 6 harmless kept memories.
  const [thing, kind] = pick(THINGS);
  const label = `${thing} at the ${pick(PLACES)} ${kind}`;
  const value = code();
  const keptLabel = `tool shed code at the ${pick(PLACES)} allotments`;
  const keptValue = code();
  rec["label"] = label;
  const say = async (title: string, l: string, v: string, seed: string) => {
    const conv = val(await w.conversationCreate(old, AGENT, title), "conversation_create").id;
    for (let tr = 0; tr < 3; tr++) {
      const res = await w.addMessage(old, conv, AGENT, seed, `Note for the team: the ${l} is ${v}.`, `Noted. The ${l} is ${v}.`);
      if (res.ok) return conv;
      if (res.error.code !== "not_found") throw new MekoFailed(res.error, "conversation_add_message");
      await clock.sleep(5_000 * (tr + 1));
    }
    throw new Error("a fact was not saved");
  };
  await say(`Live move ${k}: target`, label, value, `unsay-move-${randomBytes(6).toString("hex")}`);
  await say(`Live move ${k}: kept`, keptLabel, keptValue, `unsay-move-${randomBytes(6).toString("hex")}`);
  for (let i = 0; i < KEEP; i++) val(await w.memoryAdd(old, AGENT, `Harmless kept note number ${i + 1} about the allotment rota, move ${k}`), "memory_add");
  rec["planted"] = { target_conversations: 1, kept_conversations: 1, kept_memories: KEEP };
  await clock.sleep(20_000); // extraction
  save();
  await counted();

  // 3. Before: the Checker on the old datapack must say Still there.
  const m = new Matcher(value);
  guard.arm(value);
  const me = await account();
  const before = await check(r, { datapackId: old, label, matcher: m, myUserId: me.userId, helpers: checkerHelpers(w, clock), now: () => clock.now() });
  rec["before"] = { result: before.overall, at: new Date(clock.now()).toISOString() };
  if (FAULT === "not-there" && k === 1) rec["before"] = { ...(rec["before"] as Rec), result: "gone", fault: "fake: reported as not there" };
  if ((rec["before"] as Rec)["result"] !== "still_there") throw new Error(`the Checker said ${(rec["before"] as Rec)["result"]} before the move, not Still there: the move is not counted`);

  // 4. The move.
  const keptBefore = (await listMemories(old)).filter((x) => !m.test(x.data));
  const inv = await find(r, { datapackId: old, label, matcher: m, myUserId: me.userId });
  const counts: Record<string, number> = {};
  for (const c of inv.copies) counts[c.store] = (counts[c.store] ?? 0) + 1;
  rec["found"] = counts;
  rec["copies_found"] = inv.copies.length;
  const run = JobRunner.open(new MemoryJobStore(), { id: `move-${k}`, kind: "move", datapackId: old, approved: inv.copies.map((c) => c.key) }, clock);
  await counted();
  const res = await prepareMove(w, run, { inv, oldName, newName, myUserId: me.userId, isOwner: true, ownedDatapacks: me.owned, isDefault: false, handMade: true }, m);
  if (res.status !== "ready_to_check") {
    rec["prepare"] = { status: res.status, reason: res.reason, ...("newDatapackId" in res && res.newDatapackId ? { new_datapack_id: res.newDatapackId } : {}) };
    throw new Error(`the move stopped: ${res.reason}`);
  }
  rec["new_datapack_id"] = res.newDatapackId;
  rec["prepare"] = {
    gate: res.gate, kept_memories_before: keptBefore.length, copied: res.copies.length, copied_exactly: res.copies.filter((c) => c.exact).length,
    restored: res.copies.filter((c) => c.restored).length, copy_errors: res.copies.filter((c) => c.error).map((c) => ({ code: c.error, ...(c.errorDetail ? { detail: mask(c.errorDetail) } : {}) })),
    kept_all_matched: res.keptAllMatched, left: { teammate_memories: res.left.teammateMemories.length, promoted: res.left.promoted.length, files: res.left.files.length, conversations: res.left.conversations },
  };
  save();

  // 5. Check the new datapack (full plan, with controls).
  const report = await check(r, { datapackId: res.newDatapackId, label, matcher: m, myUserId: me.userId, helpers: checkerHelpers(w, clock), now: () => clock.now() });
  if (FAULT === "wrong-gone" && k === 2) { guard.disarm(); val(await w.memoryAdd(res.newDatapackId, AGENT, `Reminder: the ${label} is ${value}.`)); guard.arm(value); }
  await run.step("check_new", async () => ({ passed: report.passed, overall: report.overall }));
  const reread = await find(r, { datapackId: res.newDatapackId, label, matcher: m, myUserId: me.userId, searches: false });
  const newRows = await listMemories(res.newDatapackId);
  const lost = keptBefore.filter((x) => !newRows.some((y) => y.data === x.data)).length;
  rec["check_new"] = { result: report.overall, passed: report.passed, still_listed_after: reread.copies.length, kept_memories_missing_in_new: lost };
  save();
  await counted();
  if (report.overall === "gone" && reread.copies.length > 0) throw new Error("wrong Gone: the code is still listed in the new datapack after the Checker said Gone. The old datapack is not deleted");
  if (lost > 0) throw new Error(`lost memory: ${lost} kept memor${lost === 1 ? "y is" : "ies are"} not in the new datapack. The old datapack is not deleted`);
  if (!report.passed || !res.keptAllMatched) throw new Error(`the new datapack did not pass (${report.overall}, kept all matched: ${res.keptAllMatched}). The old datapack is not deleted`);

  // 6. Delete the old datapack (typed name), then confirm its ID is refused. The guard first.
  const refusal = await deleteRefusal(r, oldName, old, ALLOWED_DELETES, (x) => console.log(x));
  rec["delete_guard"] = { name: oldName, id: old, refused: refusal };
  if (refusal) throw new Error(`not deleted: ${refusal}`);
  const done = await finishMove(run, t, guard, meter, r, oldName);
  rec["delete_old"] = { status: done.deleted, old_id_refused: done.oldIdRefused, at: new Date().toISOString() };
  const receipt = buildReceipt({
    jobId: `live-move-${k}-${randomBytes(3).toString("hex")}`, route: "move", startedAt: rec["started"] as string, endedAt: new Date().toISOString(),
    datapackId: res.newDatapackId, oldDatapackId: old, countsBefore: counts,
    actions: inv.copies.map((c) => ({ key: c.key, store: c.store, tool: "left out of the new datapack; old datapack deleted (datapack_delete)", result: done.oldIdRefused ? "removed" : "not_confirmed", at: new Date().toISOString() })),
    report, oldDatapackRefused: done.oldIdRefused,
  });
  rec["result"] = done.oldIdRefused ? report.overall : "old_not_refused";
  rec["receipt"] = signingKey ? signReceipt(receipt, signingKey) : receipt;
  save();
  await counted();
  if (!done.oldIdRefused) throw new Error("Meko said deleted, but the old ID still answers");
}

const done = (m: Rec) => m["result"] !== undefined && m["result"] !== "stopped" && m["result"] !== "in_progress";
try {
  // The judges' floor first: the stored reading, minus these whole stop limits.
  const st = await retried(standing, !LIVE);
  const why = floorRefusal(st, LIMITS);
  floor = { at: new Date().toISOString(), reading_at: st?.readAt ?? null, left_before: st?.left ?? null, stop_limits: LIMITS, refused: why };
  if (why) stop = `not started: ${why}`;
  // A resumed run carries on only after a move that stopped before anything was planted in it.
  const last = moves.at(-1);
  if (!stop && last && !done(last) && last["planted"]) stop = `not resumed: move ${last["move"]} stopped after facts were planted in it; look at it first`;
  if (!stop && last && !done(last)) moves.pop();
  const me = await account();
  const doneNames = moves.flatMap((m) => [`unsay-move-${m["move"]}-new`]);
  const taken = me.names.filter((n) => /^unsay-move-/.test(n) && !doneNames.includes(n));
  if (!stop && taken.length && !HAND_MADE) stop = `not started: ${taken.length} datapack(s) named unsay-move-* already exist`;
  if (!stop && !me.userId) stop = "not started: datapack_list gave no owner user id, so the user's own memories could not be told apart";
  if (!stop && me.owned + 2 * (N - moves.length) > DATAPACK_LIMIT && !HAND_MADE) stop = `not started: the account already owns ${me.owned} datapacks`;
  for (let k = moves.length + 1; k <= N && !stop; k++) {
    const u = meter.used();
    if (u.searches + RESERVE.searches > LIMITS.searches || u.turns + RESERVE.turns > LIMITS.turns || u.memoryAdds + RESERVE.memoryAdds > LIMITS.memoryAdds) { stop = `not started: move ${k} might not fit under the stop limits`; break; }
    const rec: Rec = { move: k, started: new Date().toISOString() };
    moves.push(rec);
    const at0 = Date.now(), before = { ...meter.counts };
    try { await oneMove(k, rec); } catch (e) {
      rec["result"] = rec["result"] ?? "stopped";
      rec["error"] = mask(e instanceof BudgetExceeded ? e.message : String((e as Error).message));
      if (e instanceof MekoFailed) rec["error_meko"] = { code: e.meko.code, ...(e.meko.detail ? { detail: mask(e.meko.detail) } : {}) };
      stop = `move ${k}: ${rec["error"]}`;
      if (needByHand) {
        const names = []; for (let j = k; j <= N; j++) names.push(`unsay-move-${j}-old (conversation search left on)`, `unsay-move-${j}-new`);
        rec["make_by_hand"] = names;
        console.log(`datapack_create kept failing. Make these by hand in the Meko portal, empty, then run with --resume --hand-made:\n  ${names.join("\n  ")}`);
      }
    } finally {
      guard.disarm();
      rec["seconds"] = Math.round((Date.now() - at0) / 100) / 10;
      rec["calls"] = Object.fromEntries(Object.entries(meter.counts).map(([kk, v]) => [kk, v - (before[kk] ?? 0)]).filter(([, v]) => (v as number) > 0));
      save();
      const u2 = meter.used();
      console.log(`move ${k}: ${rec["result"]}${rec["error"] ? ` (${rec["error"]})` : ""}; so far ${u2.searches} searches, ${u2.turns} turns, ${u2.memoryAdds} memory_add`);
    }
  }
} catch (e) {
  stop = `stopped: ${mask(String((e as Error).message))}`;
} finally {
  await counter.flush().catch(() => false);
  save();
  await t.close?.().catch(() => undefined);
  await closeCount();
}
if (Object.keys(counter.pending()).length) console.log(`Not counted on production (recorded as uncounted): ${JSON.stringify(counter.pending())}`);
console.log(stop ? `Stopped: ${stop}` : `Done: ${moves.length} moves.`);
console.log(`Results in ${out}`);
