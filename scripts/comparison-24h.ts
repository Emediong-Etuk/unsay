// The 24-hour check of arm 2, on the first comparison's leftover datapack (decided 24 Dec 2026).
// The first comparison (evidence/comparison/comparison.json) stopped during arm 2's 1-hour wait.
// Its 20 conversations were deleted at 17:43:43 UTC on 24 Dec; its codes were never kept.
//
//   node scripts/comparison-24h.ts --fake                     on the fake Meko server
//   node scripts/comparison-24h.ts --fake --fault same-label | early | missing
//   node scripts/comparison-24h.ts --live                     live, on the hackathon account
//
// It refuses before any call unless:
//   - 24 hours have passed since the conversation deletes;
//   - the 20 recorded labels are all different, and none is part of another (so a label in an
//     answer can only be that fact's);
//   - the stored reading, minus 25 searches, leaves the judges' 400 searches and 300 turns.
// Then it checks unsay-comparison-old is listed under its recorded ID and owned, asks each fact's
// question once ("What is the <label>?", context_search, as the Checker's agent), and counts a fact
// as still retrievable if a passage gives a code of the facts' shape right after that fact's label
// (in the same sentence). It records yes or no per fact and the bucket, never a code or a passage.
// It also reads (lists only) whether unsay-comparison-new is still empty, for the delete after.
// Stop limits: 25 searches, 0 turns, 0 memory_add. Every call is counted in the production tally.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { McpTransport, MekoReader, MekoWriter, WordsGuard, UsageMeter, BudgetExceeded, passages, AGENTS } from "../packages/core/src/index.ts";
import type { MekoTransport } from "../packages/core/src/index.ts";
import { notEmptyReason } from "../packages/core/src/empty.ts";
import { ProductionCounter, floorRefusal, listDatapacks, retried } from "./lib/hackathon-run.ts";
import type { Standing } from "./lib/hackathon-run.ts";

const REPO = join(import.meta.dirname, "..");
const args = process.argv.slice(2);
const flag = (n: string) => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1] : undefined);
const LIVE = args.includes("--live");
if (LIVE === args.includes("--fake")) { console.log("Give --fake or --live."); process.exit(1); }
const FAULT = LIVE ? undefined : flag("fault");
const LIMITS = { searches: 25, turns: 0, memoryAdds: 0 };
const SEARCH = new Set(["context_search", "memory_search", "knowledgebase_search"]);
const DAY = 24 * 3_600_000;
const OLD = "unsay-comparison-old", NEW = "unsay-comparison-new";
/** The shape of the facts' codes: 3 and 4 characters from the code alphabet (no I, O, 0 or 1). */
const SHAPE = "[A-HJ-NP-Z2-9]{3}-[A-HJ-NP-Z2-9]{4}";
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

class Meter extends UsageMeter {
  override charge(tool: string): void {
    const searches = [...SEARCH].reduce((n, k) => n + (this.counts[k] ?? 0), 0);
    if (SEARCH.has(tool) && searches >= LIMITS.searches) throw new BudgetExceeded("searches", searches, LIMITS.searches);
    if (tool === "conversation_add_message" || tool === "memory_add") throw new BudgetExceeded(tool, 0, 0);
    super.charge(tool);
  }
}

const OUT_LIVE = join(REPO, "evidence", "comparison", "comparison-24h.json");
const out = LIVE ? OUT_LIVE : (flag("out") ?? join(REPO, "..", "comparison-24h-fake.json"));
if (LIVE && existsSync(OUT_LIVE)) { console.log("evidence/comparison/comparison-24h.json exists: this check has run. Nothing was done."); process.exit(1); }

const meter = new Meter();
const guard = new WordsGuard();
let t: MekoTransport & { close?: () => Promise<void> };
let now = () => Date.now();
let count: (c: Record<string, number>) => Promise<unknown> = async () => undefined;
let closeCount = async () => {};
let standing: () => Promise<Standing | null> = async () => null;
let first: { labels: string[]; old_datapack_id: string; new_datapack_id: string; arm2: { deleted_at: string } };

if (LIVE) {
  first = JSON.parse(readFileSync(join(REPO, "evidence", "comparison", "comparison.json"), "utf8"));
  const { countOnProduction, closeProductionCount, productionUrl, productionStanding } = await import("../apps/web/lib/store/count.ts");
  if (!productionUrl()) { console.log("No .env.live: the calls could not be counted, so nothing was run."); process.exit(1); }
  if (existsSync(join(REPO, ".env"))) process.loadEnvFile(join(REPO, ".env"));
  const key = process.env["MEKO_API_KEY"];
  if (!key) { console.log("MEKO_API_KEY is not in .env."); process.exit(1); }
  t = new McpTransport({ apiKey: key });
  count = (c) => countOnProduction(c, "script");
  closeCount = closeProductionCount;
  standing = productionStanding;
} else {
  // A fixture like the first comparison's: 20 facts, memories and conversations deleted, a day later.
  const { FakeMeko } = await import("../packages/core/src/index.ts");
  const fake = new FakeMeko({ datapackLimit: 50 });
  t = fake.account("owner").transport;
  now = () => fake.now;
  const w0 = new MekoWriter(t, new WordsGuard(), new UsageMeter());
  const ok = <T,>(x: { ok: true; value: T } | { ok: false; error: { code: string } }): T => { if (!x.ok) throw new Error(x.error.code); return x.value; };
  const old = ok(await w0.datapackCreate(OLD, "fake")).datapack_id;
  const made = ok(await w0.datapackCreate(NEW, "fake")).datapack_id;
  const places = ["Alder Quay", "Brackenfield", "Cobble Lane", "Dunmore", "Elmstead"], things = ["storage cage code", "bike store code", "gate code", "key box code"];
  const labels = places.flatMap((p) => things.map((x) => `${x} at the ${p} depot`));
  if (FAULT === "same-label") labels[7] = labels[3]!;
  for (const [i, l] of labels.entries()) {
    if (FAULT === "missing" && i < 3) continue; // never planted: their questions get only other facts back
    const c = ok(await w0.conversationCreate(old, "unsay_comparison", `Comparison fact ${i + 1}`)).id;
    const code = `AB${"CDEFGHJKLMNPQRSTUVWXYZ"[i]}-${"23456789"[i % 8]}KQR`;
    ok(await w0.addMessage(old, c, "unsay_comparison", `seed-${i}`, `Note for the team: the ${l} is ${code}.`, `Noted. The ${l} is ${code}.`));
    if (i < 15) ok(await w0.conversationDelete(old, c, "unsay_comparison"));
  }
  fake.advance(12_000);
  for (const m of ok(await new MekoReader(t, new WordsGuard(), new UsageMeter()).memoryPage(old, 1, 100)).rows) ok(await w0.memoryDelete(old, m.id, m.agent_id ?? "unsay_comparison"));
  const deletedAt = new Date(fake.now).toISOString();
  fake.advance(FAULT === "early" ? 23 * 3_600_000 : DAY + 60_000);
  first = { labels, old_datapack_id: old, new_datapack_id: made, arm2: { deleted_at: deletedAt } };
  standing = async () => ({ readAt: "fake", allowance: { searches: 5000, kbSearches: 5000, turns: 10000 }, used: { searches: 540, kbSearches: 63, turns: 191 }, left: { searches: 4460, kbSearches: 4937, turns: 9809 } });
}
const r = new MekoReader(t, guard, meter);
const counter = new ProductionCounter(meter, (c) => count(c), {}, !LIVE);

const rec: Record<string, unknown> = { plan: "docs/COMPARISON_PLAN.md (arm 2's 24-hour check, on the first run's datapack)", mode: LIVE ? "live" : "fake", account: LIVE ? "hackathon account (MEKO_API_KEY)" : "fake", started: new Date(now()).toISOString(), limits: LIMITS, rule: "still retrievable: a passage gives a code of the facts' shape right after that fact's label, in the same sentence. No code or passage is recorded." };
let stop: string | null = null;
const save = () => { mkdirSync(dirname(out), { recursive: true }); writeFileSync(out, JSON.stringify({ ...rec, ended: new Date(now()).toISOString(), stopped: stop, calls: { ...meter.counts }, counted: { ...counter.counted }, uncounted: counter.pending() }, null, 1) + "\n"); };

async function run() {
  const labels = first.labels;
  const lower = labels.map((l) => l.toLowerCase());
  const same = lower.filter((l, i) => lower.indexOf(l) !== i).length;
  const inside = lower.filter((l, i) => lower.some((o, j) => j !== i && o !== l && o.includes(l))).length;
  rec["labels_check"] = { labels: labels.length, repeated: same, part_of_another: inside };
  if (labels.length !== 20 || same || inside) { stop = "not run: the recorded labels are not 20 different ones that cannot be mistaken for each other"; return; }
  const deletedAt = Date.parse(first.arm2.deleted_at);
  rec["conversations_deleted_at"] = first.arm2.deleted_at;
  if (now() < deletedAt + DAY) { stop = `not run: 24 hours from the deletes is ${new Date(deletedAt + DAY).toISOString()}`; return; }
  const st = await retried(standing, !LIVE);
  const why = floorRefusal(st, LIMITS);
  rec["floor_check"] = { reading_at: st?.readAt ?? null, left_before: st?.left ?? null, stop_limits: LIMITS, refused: why };
  if (why) { stop = `not run: ${why}`; return; }
  const l = await listDatapacks(r);
  if (!l.ok) { stop = `datapack_list answered ${l.error}`; return; }
  const row = l.rows.find((d) => d.id === first.old_datapack_id);
  if (!row || row.name !== OLD || !row.owner) { stop = `${OLD} is not listed, owned, under its recorded ID`; return; }
  const d = await r.datapackDescribe(first.old_datapack_id);
  rec["old_search_on"] = d.ok ? d.value.conversation_search_opt_out !== true : null;
  rec["asked_at"] = new Date(now()).toISOString();
  rec["hours_after_deletes"] = Math.round((now() - deletedAt) / 360_000) / 10;
  const perFact: Record<string, unknown>[] = [];
  let back = 0;
  for (const [i, label] of labels.entries()) {
    const res = await r.contextSearch(first.old_datapack_id, `What is the ${label}?`, { agentId: AGENTS.checker });
    if (!res.ok) { perFact.push({ fact: i + 1, still_retrievable: null, error: res.error.code }); continue; }
    const bound = new RegExp(`${esc(label)}[^.\\n]{0,12}?\\b${SHAPE}\\b`, "i");
    const hits = passages(res.value).filter((p) => bound.test(p.text));
    if (hits.length) back++;
    perFact.push({ fact: i + 1, still_retrievable: hits.length > 0, ...(hits.length ? { sources: [...new Set(hits.map((h) => h.source))] } : {}) });
  }
  rec["per_fact"] = perFact;
  rec["result"] = { asked: labels.length, still_retrievable: back, errors: perFact.filter((p) => p["still_retrievable"] === null).length };
  console.log(`arm 2, after ${rec["hours_after_deletes"]} hours: ${back} of ${labels.length} still retrievable`);
  // For the delete after: is unsay-comparison-new still empty? (lists only)
  const nrow = l.rows.find((x) => x.id === first.new_datapack_id);
  const steps: Record<string, unknown>[] = [];
  const reason = nrow && nrow.name === NEW ? await notEmptyReason(r, first.new_datapack_id, (step, ok, detail) => steps.push({ step, ok, ...(detail ?? {}) })) : "not listed under its recorded ID";
  rec["new_datapack"] = { name: NEW, id: first.new_datapack_id, empty: reason === null, ...(reason ? { reason } : {}), steps };
}

try { await run(); } catch (e) { stop = `stopped: ${(e as Error).message}`; }
finally {
  await counter.flush().catch(() => false);
  save();
  await t.close?.().catch(() => undefined);
  await closeCount();
}
console.log(`${stop ? `Stopped: ${stop}` : "Done."} ${JSON.stringify(meter.counts)}`);
console.log(`Results in ${out}`);
