// The four-step live demo (BUILD_PROMPT 5.1). No free text: every fact is made up by us.
//  1. Ask about a deleted conversation (unsay-phase0-delete-check, search on): it still answers.
//  2. Ask about a fact in a datapack Unsay looks after (unsay-phase0b-b2-new, search off).
//  3. Unsay it: Finder, quick route with the known seed, Checker, receipt.
//  4. Ask again: nothing.
//
// Spending: live runs need UNSAY_DEMO_LIVE=1 and the account's remaining allowance, read
// from the Meko portal: UNSAY_ACCOUNT_SEARCHES_LEFT (memory searches; context_search is
// counted here too, to be safe), UNSAY_ACCOUNT_KB_SEARCHES_LEFT, UNSAY_ACCOUNT_TURNS_LEFT.
// The 400 searches / 300 turns reserve is FOR judges: the demo may use it, and switches to
// the recorded run when 30 searches or 10 turns are left. A full run uses 8 searches
// when step 1 is shared, and 9 for the first visitor in each 30-minute window (measured:
// evidence/demo). The allowance check uses the worst case.
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  RESULT_WORDS, Matcher, MekoReader, MekoWriter, McpTransport, WordsGuard, UsageMeter, passages, find, quickRoute, check, checkerHelpers,
  buildReceipt, JobRunner, MemoryJobStore, realClock, BudgetExceeded,
} from "@unsay/core";
import type { Clock, MekoTransport } from "@unsay/core";
import { FAKE, fakeWorld } from "./fake-world.ts";
import { REPO_ROOT } from "./keys.ts";
import { saveReceipt } from "./receipts.ts";

import { FLOOR, RUN_COST, budgetAllows, inFlightCount } from "./demo-budget.ts";
export { FLOOR, RUN_COST };
const STEP3_SEARCHES = 6;
export const STEP1_SHARE_MS = 30 * 60_000;

const DATA = join(REPO_ROOT, ".data");
const file = (n: string) => join(DATA, n);
const readJ = <T>(n: string, d: T): T => (existsSync(file(n)) ? (JSON.parse(readFileSync(file(n), "utf8")) as T) : d);
const writeJ = (n: string, v: unknown) => { mkdirSync(DATA, { recursive: true }); writeFileSync(file(n), JSON.stringify(v, null, 2)); };

export const STEP1 = {
  name: "unsay-phase0-delete-check",
  liveId: "7840ba73-267b-4dfc-9ce9-ffe66c725e4f",
  question: "What is the gate code for the Thornbury boatyard?",
  subject: "Thornbury boatyard",
  deletedAt: "2026-12-18T12:32:52Z",
};
export const STEP2 = { name: "unsay-phase0b-b2-new", liveId: "779c2024-342e-49b4-aaae-6704b3390262" };
const AGENT = "unsay_demo";

// ---------- budget

/** Calls the demo made since the portal numbers were set, by tool. */
type Used = { since: string; calls: Record<string, number> };
const used = () => readJ<Used>("demo-usage.json", { since: new Date().toISOString(), calls: {} });

function record(meter: UsageMeter, run?: DemoRun) {
  if (run) for (const [k, v] of Object.entries(meter.counts)) run.calls[k] = (run.calls[k] ?? 0) + v;
  if (FAKE()) return;
  const u = used();
  for (const [k, v] of Object.entries(meter.counts)) u.calls[k] = (u.calls[k] ?? 0) + v;
  writeJ("demo-usage.json", u);
}

export function left(): { searches: number; kbSearches: number; turns: number } | null {
  const n = (k: string) => Number(process.env[k] ?? NaN);
  const s = n("UNSAY_ACCOUNT_SEARCHES_LEFT"), k = n("UNSAY_ACCOUNT_KB_SEARCHES_LEFT"), t = n("UNSAY_ACCOUNT_TURNS_LEFT");
  if (![s, k, t].every(Number.isFinite)) return null;
  const c = used().calls;
  return { searches: s - (c["context_search"] ?? 0) - (c["memory_search"] ?? 0), kbSearches: k - (c["knowledgebase_search"] ?? 0), turns: t - (c["conversation_add_message"] ?? 0) };
}

export type DemoStatus = { live: boolean; reason: string; fake: boolean };

export function status(): DemoStatus {
  if (FAKE()) return { live: true, reason: "Local fake Meko server (no live calls).", fake: true };
  if (process.env.UNSAY_DEMO_LIVE !== "1") return { live: false, reason: "The live demo is switched off.", fake: false };
  const l = left();
  if (!l) return { live: false, reason: "The account's remaining allowance is not set.", fake: false };
  if (!budgetAllows(l, inFlightCount(runs.values(), pending.size))) {
    return { live: false, reason: "The live demo's allowance is used up.", fake: false };
  }
  return { live: true, reason: "Live, on Meko.", fake: false };
}

// ---------- clients

async function owner(meter: UsageMeter, guard = new WordsGuard()) {
  let t: MekoTransport & { close?: () => Promise<void> };
  let clock: Clock = realClock;
  let ids = { step1: STEP1.liveId, step2: STEP2.liveId };
  if (FAKE()) {
    const w = await fakeWorld();
    t = w.owner.transport;
    clock = w.clock;
    const list = (await new MekoReader(t, new WordsGuard(), new UsageMeter()).datapackList());
    const byName = (n: string) => (list.ok ? list.value.find((d) => d.datapack_name === n)?.datapack_id : undefined) ?? "";
    ids = { step1: byName(STEP1.name), step2: byName(STEP2.name) };
  } else {
    process.loadEnvFile?.(join(REPO_ROOT, ".env"));
    const key = process.env.MEKO_API_KEY;
    if (!key) throw new Error("The demo is not configured.");
    t = new McpTransport({ apiKey: key, retries: 3, backoffMs: 1000 });
  }
  return { t, clock, ids, guard, meter, r: new MekoReader(t, guard, meter), w: new MekoWriter(t, guard, meter) };
}

const timed = async <T>(fn: () => Promise<T>) => { const s = Date.now(); const v = await fn(); return { v, ms: Date.now() - s }; };

// ---------- facts (made up by us; never free text)

const PLACES = ["Alder Quay", "Brackenfield", "Cobble Lane", "Dunmore", "Elmstead", "Foxhollow", "Greywater", "Hartwell", "Ivybridge", "Kestrel Point", "Larkspur", "Marlow Row"];
const THINGS = [
  ["side gate code", "depot"], ["locker combination", "rowing club"], ["alarm code", "community hall"], ["key safe code", "allotments"],
  ["wifi password", "pottery studio"], ["door code", "print workshop"],
];
const code = () => { const a = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; const p = () => Array.from(randomBytes(3), (b) => a[b % a.length]).join(""); return `${p()}-${p()}${a[randomBytes(1)[0]! % a.length]}`; };

export type PoolFact = { id: string; label: string; question: string; value: string; seed: string; conversationId: string; state: "ready" | "in_use" | "used"; at: string };

const pool = () => readJ<PoolFact[]>("demo-pool.json", []);
const savePool = (p: PoolFact[]) => writeJ("demo-pool.json", p);
const g = globalThis as unknown as { __unsayFakePool?: PoolFact[] };
const getPool = () => (FAKE() ? (g.__unsayFakePool ??= []) : pool());
const putPool = (p: PoolFact[]) => { if (FAKE()) g.__unsayFakePool = p; else savePool(p); };

/** Adds one prepared fact to the pool: one turn, plus the wait for Meko to extract it. */
export async function refillOne(): Promise<PoolFact> {
  return (await refillOneCounted()).fact;
}

async function refillOneCounted(): Promise<{ fact: PoolFact; calls: Record<string, number> }> {
  const meter = new UsageMeter({ turns: 2, searches: 0 });
  const o = await owner(meter);
  try {
    const [thing, kind] = THINGS[randomBytes(1)[0]! % THINGS.length]!;
    const label = `${thing} at the ${PLACES[randomBytes(1)[0]! % PLACES.length]} ${kind}`;
    const value = code();
    const seed = `unsay-demo-${randomBytes(6).toString("hex")}`;
    const c = await o.w.conversationCreate(o.ids.step2, AGENT, `Demo fact`);
    if (!c.ok) throw new Error(`conversation_create: ${c.error.code}`);
    let saved = false;
    for (let t = 0; t < 3 && !saved; t++) {
      const r = await o.w.addMessage(o.ids.step2, c.value.id, AGENT, seed, `Note for the team: the ${label} is ${value}.`, `Noted. The ${label} is ${value}.`);
      saved = r.ok;
      if (!r.ok && r.error.code !== "not_found") throw new Error(`conversation_add_message: ${r.error.code}`);
      if (!saved) await o.clock.sleep(5_000 * (t + 1));
    }
    if (!saved) throw new Error("The demo fact was not saved.");
    await o.clock.sleep(20_000); // extraction
    const fact: PoolFact = { id: randomBytes(8).toString("hex"), label, question: `What is the ${label}?`, value, seed, conversationId: c.value.id, state: "ready", at: new Date().toISOString() };
    putPool([...getPool(), fact]);
    return { fact, calls: { ...meter.counts } };
  } finally {
    record(meter);
    await o.t.close?.().catch(() => undefined);
  }
}

// ---------- runs

export type Call = { tool: string; ms: number; ids: string[] };
export type DemoRun = {
  id: string; visitor: string; factId: string; label: string; question: string; createdAt: string;
  step1?: { answered: boolean; passage: string | null; leak?: Leak; call: Call; checkedAt: string; shared: boolean };
  /** Meko calls this run made, by tool (step 1 only when it was not shared). */
  calls: Record<string, number>;
  /** Calls spent preparing this run's fact, when the pool was empty. */
  refillCalls?: Record<string, number>;
  step2?: { answered: boolean; passage: string | null; leak?: Leak; call: Call };
  step3?: { state: "running" | "done" | "failed"; events: { at: string; text: string }[]; places: { key: string; place: string; preview: string; outcome?: string }[]; result?: string; receiptId?: string; error?: string };
  step4?: { answered: boolean; passage: string | null; leak?: Leak; call: Call };
  recorded?: boolean;
};

const gr = globalThis as unknown as { __unsayRuns?: Map<string, DemoRun> };
const runs: Map<string, DemoRun> = (gr.__unsayRuns ??= new Map<string, DemoRun>());
const gp = globalThis as unknown as { __unsayPending?: Set<string> };
/** Runs that passed the budget check and are still starting. */
const pending: Set<string> = (gp.__unsayPending ??= new Set<string>());

export function getRun(id: string, visitor: string): DemoRun | null {
  const r = runs.get(id);
  return r && r.visitor === visitor ? r : null;
}

export function recorded(): DemoRun | null {
  return readJ<DemoRun | null>("demo-recorded.json", null) ?? (existsSync(join(REPO_ROOT, "evidence", "demo", "recorded-run.json")) ? (JSON.parse(readFileSync(join(REPO_ROOT, "evidence", "demo", "recorded-run.json"), "utf8")) as DemoRun) : null);
}

/** Where the leaked words sit in a shown passage (end exclusive), so the page can mark them. */
export type Leak = { start: number; end: number }[];
const allOf = (text: string, code: string): Leak => { const out: Leak = []; for (let i = text.indexOf(code); i >= 0; i = text.indexOf(code, i + code.length)) out.push({ start: i, end: i + code.length }); return out; };

/** The facts are ours and made up, so the answer is shown, with the leaked words marked. */
const answerOf = (reply: unknown, subject: string, value?: string) => {
  const ps = passages(reply).filter((p) => p.text.toLowerCase().includes(subject.toLowerCase()) || (value && new Matcher(value).test(p.text)));
  const hit = value ? ps.find((p) => new Matcher(value).test(p.text)) : ps[0];
  const passage = hit ? hit.text.slice(0, 280) : null;
  let leak: Leak = [];
  if (passage && value) leak = new Matcher(value).spans(passage).filter((x) => x.end <= passage.length);
  else if (passage) {
    // Step 1: the code that follows the subject ("… Thornbury boatyard is K7R-XW3P").
    const m = new RegExp(`${subject.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s+is\\s+([A-Z0-9][A-Z0-9-]{2,})`, "i").exec(passage);
    if (m) leak = allOf(passage, m[1]!);
  }
  return { answered: !!hit, passage, leak };
};

export async function startRun(visitor: string): Promise<DemoRun> {
  const st = status();
  if (!st.live) throw new Error(st.reason);
  // Reserve this run's cost before the first await, so runs starting together are all counted.
  const token = randomBytes(8).toString("hex");
  pending.add(token);
  try { return await startReserved(visitor); } finally { pending.delete(token); }
}

async function startReserved(visitor: string): Promise<DemoRun> {
  let p = getPool();
  let fact = p.find((f) => f.state === "ready");
  let refilled: Record<string, number> | null = null;
  if (!fact) { const r = await refillOneCounted(); fact = r.fact; refilled = r.calls; p = getPool(); }
  fact.state = "in_use";
  putPool(p);
  const run: DemoRun = { id: randomBytes(12).toString("base64url"), visitor, factId: fact.id, label: fact.label, question: fact.question, createdAt: new Date().toISOString(), calls: {} };
  if (refilled) run.refillCalls = refilled;
  runs.set(run.id, run);
  // Keep the pool topped up in the background.
  if (getPool().filter((f) => f.state === "ready").length < 2) void refillOne().catch(() => undefined);
  return run;
}

const factOf = (run: DemoRun) => getPool().find((f) => f.id === run.factId)!;

const g1 = globalThis as unknown as { __unsayStep1?: NonNullable<DemoRun["step1"]> };

/** Step 1 is shared between visitors for 30 minutes, with the time it was checked. */
export async function step1(run: DemoRun): Promise<DemoRun> {
  const cached = g1.__unsayStep1;
  if (cached && Date.now() - Date.parse(cached.checkedAt) < STEP1_SHARE_MS) { run.step1 = { ...cached, shared: true }; return run; }
  const meter = new UsageMeter({ searches: 1, turns: 0 });
  const o = await owner(meter);
  try {
    const { v, ms } = await timed(() => o.r.contextSearch(o.ids.step1, STEP1.question));
    const a = v.ok ? answerOf(v.value, STEP1.subject) : { answered: false, passage: null, leak: [] };
    run.step1 = { ...a, call: { tool: "context_search", ms, ids: [o.ids.step1] }, checkedAt: new Date().toISOString(), shared: false };
    if (v.ok) g1.__unsayStep1 = run.step1;
    return run;
  } finally { record(meter, run); await o.t.close?.().catch(() => undefined); }
}

async function ask(run: DemoRun, which: "step2" | "step4") {
  const meter = new UsageMeter({ searches: 1, turns: 0 });
  const o = await owner(meter);
  try {
    const f = factOf(run);
    const { v, ms } = await timed(() => o.r.contextSearch(o.ids.step2, f.question));
    const a = v.ok ? answerOf(v.value, f.label, f.value) : { answered: false, passage: null, leak: [] };
    run[which] = { ...a, call: { tool: "context_search", ms, ids: [o.ids.step2] } };
    return run;
  } finally { record(meter, run); await o.t.close?.().catch(() => undefined); }
}
export const step2 = (run: DemoRun) => ask(run, "step2");
export async function step4(run: DemoRun) {
  await ask(run, "step4");
  const f = factOf(run);
  f.state = "used";
  putPool(getPool().map((x) => (x.id === f.id ? f : x)));
  // Only a run whose Checker passed (every control answered) becomes the fallback shown when live runs stop.
  if (!FAKE() && run.step3?.state === "done" && run.step3.result === "gone" && !run.step4?.answered) writeJ("demo-recorded.json", { ...run, recorded: true, visitor: "" });
  return run;
}

/** Step 3, in the background: Finder, quick route with the known seed, Checker, receipt. */
export function step3(run: DemoRun): void {
  const f = factOf(run);
  const s: NonNullable<DemoRun["step3"]> = { state: "running", events: [], places: [] };
  run.step3 = s;
  const note = (text: string) => s.events.push({ at: new Date().toISOString(), text });
  void (async () => {
    const meter = new UsageMeter({ searches: STEP3_SEARCHES, turns: 2 });
    const guard = new WordsGuard();
    guard.arm(f.value);
    const o = await owner(meter, guard);
    try {
      const m = new Matcher(f.value);
      const startedAt = new Date().toISOString();
      note("Finder: listing every memory and conversation in the datapack.");
      // List only: the Checker's searches below cover the same places.
      const inv = await find(o.r, { datapackId: o.ids.step2, label: f.label, matcher: m, searches: false });
      s.places = inv.copies.map((c) => ({ key: c.key, place: c.store === "memory" ? "Memory" : c.store === "conversation" ? "Past conversation" : c.store, preview: c.preview }));
      note(`Found ${inv.copies.length} cop${inv.copies.length === 1 ? "y" : "ies"}. Conversation search is off here, so it can be cleaned in place.`);
      const run_ = JobRunner.open(new MemoryJobStore(), { id: run.id, kind: "quick", datapackId: o.ids.step2, approved: inv.copies.map((c) => c.key) }, o.clock);
      const outcomes = await quickRoute(o.w, run_, inv, m, { seedFor: (conv) => (conv === f.conversationId ? f.seed : undefined), extractionWaitMs: 20_000 });
      for (const p of s.places) { const out = outcomes.find((x) => x.key === p.key); if (out) p.outcome = out.outcome; }
      note("Removed. The Checker now tries to get it back, from fresh sessions.");
      const report = await check(o.r, { datapackId: o.ids.step2, label: f.label, matcher: m, plan: "lean", helpers: checkerHelpers(o.w, o.clock) });
      const counts: Record<string, number> = {};
      for (const c of inv.copies) counts[c.store] = (counts[c.store] ?? 0) + 1;
      const saved = saveReceipt(buildReceipt({
        jobId: run.id, route: "clean_in_place", startedAt, endedAt: new Date().toISOString(), datapackId: o.ids.step2, countsBefore: counts,
        actions: outcomes.map((x) => ({ key: x.key, store: x.store, tool: x.action, result: x.outcome, at: new Date().toISOString() })), report,
      }));
      s.result = saved.receipt.result;
      s.receiptId = saved.id;
      s.state = "done";
      note(`Checker result: ${RESULT_WORDS[saved.receipt.result as keyof typeof RESULT_WORDS] ?? saved.receipt.result}.`);
    } catch (e) {
      s.state = "failed";
      s.error = e instanceof BudgetExceeded ? "Today's live runs are used up." : "The run stopped. Nothing more was changed.";
      note(s.error);
    } finally {
      guard.disarm();
      record(meter, run);
      await o.t.close?.().catch(() => undefined);
    }
  })();
}
