// Scheduled re-checks of the live demo's Gone receipts (BUILD_PROMPT 6.4 step 5), meant for a
// GitHub Actions schedule (.github/workflows/recheck.yml), so it runs while a free host sleeps.
//
// What it re-checks: demo facts only. They are made up by us and kept in the store, so the
// Checker can match them again. A user's own job cannot be re-checked yet: the site never keeps
// the words, and the opt-in fingerprint of BUILD_PROMPT 6.2 is not built.
//
// For each demo fact whose step 3 ended Gone, it finds the latest time in RECHECK_AFTER_MINUTES
// that has passed and has not been done. It runs the lean Checker plan once and saves a signed
// re-check receipt chained to the previous one. Earlier times it missed (the schedule runs late)
// are recorded as skipped, never run in a burst.
//
// Spending: every re-check first reserves its upper-bound cost with the demo's own atomic rule
// (store.reserve), so it can never take the account below the judges' floor.
//
//   npm run recheck            lists what is due; makes no Meko call
//   npm run recheck -- --live  runs what is due (at most --max, default 3)
//
// Needs DATABASE_URL (the site's database), MEKO_API_KEY and UNSAY_SIGNING_KEY_PEM (or .keys/).
// The allowance is the portal reading stored with npm run set-allowance; UNSAY_ACCOUNT_*_LEFT are
// only a fallback. Its calls go into the same tally as the site's, with source "recheck".
import { existsSync } from "node:fs";
import { join } from "node:path";

const REPO = join(import.meta.dirname, "..");
if (existsSync(join(REPO, ".env"))) process.loadEnvFile(join(REPO, ".env"));
process.chdir(join(REPO, "apps", "web")); // the site's modules find the repo from here

const args = process.argv.slice(2);
const LIVE = args.includes("--live");
const MAX = Number(args[args.indexOf("--max") + 1]) || 3;

const core = await import("@unsay/core");
const { store, databaseUrl } = await import("../apps/web/lib/store/index.ts");
const { saveReceipt } = await import("../apps/web/lib/receipts.ts");
const { envAllowance, STEP2 } = await import("../apps/web/lib/demo.ts");
const { FLOOR } = await import("../apps/web/lib/demo-budget.ts");
type PoolFact = import("../apps/web/lib/demo.ts").PoolFact;

/** Upper bound of one lean re-check: the meter's hard limits (6 searches, 2 turns), plus knowledge-base room. */
const RECHECK_COST = { searches: 6, kbSearches: 2, turns: 2 };

if (!databaseUrl()) {
  console.log("DATABASE_URL is not set, so there are no stored demo receipts to re-check. Nothing done.");
  process.exit(0);
}
const st = await store();
const pool = await st.getValue<PoolFact[]>("demo-pool", []);
const now = Date.now();

type Due = { fact: PoolFact; afterMinutes: number; missed: number[] };
const due: Due[] = [];
for (const f of pool) {
  if (!f.receiptId || !f.goneAt) continue;
  const age = (now - Date.parse(f.goneAt)) / 60_000;
  const done = new Set((f.rechecks ?? []).map((r) => r.afterMinutes));
  const passed = core.RECHECK_AFTER_MINUTES.filter((m) => m <= age && !done.has(m));
  if (passed.length) due.push({ fact: f, afterMinutes: passed[passed.length - 1]!, missed: passed.slice(0, -1) });
}
console.log(`${due.length} demo receipt(s) have a re-check due.`);
if (!LIVE || !due.length) {
  if (!LIVE && due.length) console.log("Dry run: pass --live to run them.");
  await st.close();
  process.exit(0);
}

// The portal reading stored by npm run set-allowance; UNSAY_ACCOUNT_*_LEFT only as a fallback.
const a = (await st.allowance()) ?? envAllowance();
if (!a) { console.log("No allowance is stored (npm run set-allowance) or set (UNSAY_ACCOUNT_*), so nothing is spent."); await st.close(); process.exit(1); }
const key = process.env.MEKO_API_KEY;
if (!key) { console.log("MEKO_API_KEY is not set."); await st.close(); process.exit(1); }

let ran = 0;
for (const d of due.slice(0, MAX)) {
  const f = d.fact;
  const id = `recheck:${f.id}:${d.afterMinutes}`;
  if (!(await st.reserve(id, RECHECK_COST, envAllowance(), FLOOR))) { console.log("The allowance is down to the floor: stopping."); break; }
  const meter = new core.UsageMeter({ searches: 6, turns: 2 });
  const guard = new core.WordsGuard();
  guard.arm(f.value);
  const t = new core.McpTransport({ apiKey: key, retries: 3, backoffMs: 1000 });
  const entry: NonNullable<PoolFact["rechecks"]>[number] = { afterMinutes: d.afterMinutes, at: new Date().toISOString() };
  try {
    const r = new core.MekoReader(t, guard, meter), w = new core.MekoWriter(t, guard, meter);
    // Chain to the newest receipt for this fact: the last re-check, or step 3's.
    const prevId = [...(f.rechecks ?? [])].reverse().find((x) => x.receiptId)?.receiptId ?? f.receiptId!;
    const previous = await st.loadReceipt(prevId);
    if (!previous) throw new Error("previous receipt not found");
    const startedAt = new Date().toISOString();
    const report = await core.check(r, { datapackId: STEP2.liveId, label: f.label, matcher: new core.Matcher(f.value), plan: "lean", helpers: core.checkerHelpers(w, core.realClock) });
    const saved = await saveReceipt(core.buildReceipt({
      kind: "recheck", jobId: previous.job_id, route: "clean_in_place",
      startedAt, endedAt: new Date().toISOString(), datapackId: STEP2.liveId, countsBefore: { ...previous.counts_after }, actions: [], report, previous,
    }));
    entry.receiptId = saved.id;
    entry.result = saved.receipt.result;
    console.log(`Re-check after ${d.afterMinutes} min: ${saved.receipt.result}.`);
    ran++;
  } catch (e) {
    entry.result = "failed";
    console.log(`Re-check after ${d.afterMinutes} min failed: ${e instanceof Error ? e.name : "error"}.`);
  } finally {
    guard.disarm();
    await t.close?.().catch(() => undefined);
    await st.addUsage({ ...meter.counts }, "recheck");
    await st.release(id);
  }
  // Record this one and the missed earlier times, against the latest pool.
  const latest = await st.getValue<PoolFact[]>("demo-pool", []);
  await st.putValue("demo-pool", latest.map((x) => x.id !== f.id ? x : {
    ...x, rechecks: [...(x.rechecks ?? []), ...d.missed.map((m) => ({ afterMinutes: m, at: entry.at, skipped: "the schedule ran late" })), entry],
  }));
}
console.log(`Ran ${ran} re-check(s).`);
await st.close();
