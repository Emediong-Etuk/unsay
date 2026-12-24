// Reuses Unsay's own datapack, unsay-log, in account 1 (section 6.1), once the owner has made it by
// hand in the Meko portal: datapack_create answered INTERNAL_ERROR to all 3 tries (finding 19).
// It never creates the datapack. It refuses unless unsay-log holds no conversations, no memories
// and no files. It then switches conversation search off, reads the setting back, and saves one
// full-sentence probe, which Meko must mark skipped (datapack_opted_out) before anything else is
// saved. Every step is recorded in evidence/log/unsay-log.json, with safe fields only (the
// describe reply also holds a database connection string, which is never kept).
//   node scripts/create-log.ts
// Uses MEKO_API_KEY (.env, the hackathon account); the calls go into the one production tally.
// It does not switch UNSAY_LOG on: that waits for the owner.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { McpTransport, MekoReader, MekoWriter, WordsGuard, UsageMeter, adoptLog } from "../packages/core/src/index.ts";

const REPO = join(import.meta.dirname, "..");
const OUT = join(REPO, "evidence", "log", "unsay-log.json");
if (existsSync(join(REPO, ".env"))) process.loadEnvFile(join(REPO, ".env"));
const key = process.env["MEKO_API_KEY"];
if (!key) { console.log("MEKO_API_KEY is not in .env."); process.exit(1); }
const { countOnProduction, closeProductionCount, productionUrl } = await import("../apps/web/lib/store/count.ts");
if (!productionUrl()) { console.log("No .env.live: the calls could not be counted, so nothing was run."); process.exit(1); }

const s: Record<string, unknown> & { steps: unknown[] } = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : { steps: [] };
if (s["adopted"] === true) { console.log(`unsay-log was already adopted (${String(s["datapack_id"])}): nothing to do.`); process.exit(0); }

// One probe turn at most; no search.
const meter = new UsageMeter({ searches: 0, turns: 1 });
const t = new McpTransport({ apiKey: key });
const guard = new WordsGuard();
let code = 1;
try {
  const res = await adoptLog(new MekoReader(t, guard, meter), new MekoWriter(t, guard, meter));
  s.steps.push(...res.steps.map((x) => ({ ...x, step: `adopt: ${x.step}` })));
  if (res.datapackId) s["datapack_id"] = res.datapackId;
  s["adopted"] = res.ok;
  s["opt_out"] = res.ok;
  s["refused"] = res.refused;
  mkdirSync(join(REPO, "evidence", "log"), { recursive: true });
  writeFileSync(OUT, JSON.stringify(s, null, 2) + "\n");
  for (const x of res.steps) console.log(`${x.ok ? "ok  " : "STOP"} ${x.step} ${JSON.stringify(x.detail)}`);
  console.log(res.ok ? "unsay-log is ready: empty, conversation search off, and the probe was marked skipped. UNSAY_LOG stays off until you say." : `Refused: ${res.refused}. Nothing else was saved.`);
  code = res.ok ? 0 : 1;
} finally {
  // Neon's address sometimes fails to resolve (ENOTFOUND): retry before giving up.
  if (Object.keys(meter.counts).length) {
    let ok = false;
    for (const wait of [0, 2_000, 5_000, 15_000, 30_000]) {
      await new Promise((res) => setTimeout(res, wait));
      try { await countOnProduction({ ...meter.counts }, "script"); ok = true; break; } catch { /* retry */ }
    }
    if (!ok) console.log(`The calls could not be counted on production: count these by hand: ${JSON.stringify(meter.counts)}`);
  }
  await closeProductionCount();
  await t.close?.().catch(() => undefined);
}
process.exit(code);
