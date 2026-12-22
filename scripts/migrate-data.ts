// Copies the live demo's state from .data/ (the files store) into Postgres, once.
//
//   npm run migrate-data -- --env .env.live          dry run: says what it would copy
//   npm run migrate-data -- --env .env.live --go     copies, then reads it back and compares
//
// --env names the file in the repo folder that holds DATABASE_URL (only that line is read; the
// address is never printed). Without --env, DATABASE_URL must be in the environment.
//
// What it copies:
//   - the demo's tally of Meko calls, with the date it started (so the judges' floor still holds);
//   - the demo's fact pool and its recorded run;
//   - receipts for the live demo's datapacks (step 1 and step 2), under the same ids, so their links
//     keep working.
// What it leaves: receipts for other datapacks, job state and job pages. The datapack ids give no
// way to tell a live job from a fake-mode test, and a job page can only be read by the session that
// made it, which ends after 30 minutes. Nothing in .data/ is changed or deleted.
//
// It refuses to copy into a database that already has a tally or a fact pool, so the tally is
// never counted twice.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { createPublicKey } from "node:crypto";
import { canonical, hashId, verifyReceipt } from "../packages/core/src/receipt.ts";
import type { SignedReceipt } from "../packages/core/src/receipt.ts";
import { PgStore } from "../apps/web/lib/store/postgres.ts";

const REPO = join(import.meta.dirname, "..");
const DATA = join(REPO, ".data");
const args = process.argv.slice(2);
const GO = args.includes("--go");
const envFile = args.includes("--env") ? args[args.indexOf("--env") + 1] : null;

let url = process.env.DATABASE_URL ?? null;
if (envFile) {
  if (!/^\.env(\.[a-z0-9-]+)?$/.test(envFile) || !existsSync(join(REPO, envFile))) { console.log("--env must name a .env file in the repo folder."); process.exit(1); }
  url = parseEnv(readFileSync(join(REPO, envFile), "utf8"))["DATABASE_URL"] ?? null;
}
if (!url) { console.log("No DATABASE_URL: pass --env <file> or set it."); process.exit(1); }

const LIVE_DATAPACKS = ["7840ba73-267b-4dfc-9ce9-ffe66c725e4f", "779c2024-342e-49b4-aaae-6704b3390262"].map(hashId);
const read = <T>(f: string, d: T): T => (existsSync(join(DATA, f)) ? (JSON.parse(readFileSync(join(DATA, f), "utf8")) as T) : d);

const usage = read<{ since: string; calls: Record<string, number> } | null>("demo-usage.json", null);
const poolFacts = read<unknown[] | null>("demo-pool.json", null);
const recorded = read<unknown>("demo-recorded.json", null);
const rdir = join(DATA, "receipts");
const receipts: [string, SignedReceipt][] = existsSync(rdir)
  ? readdirSync(rdir).filter((f) => f.endsWith(".json")).map((f) => [f.slice(0, -5), JSON.parse(readFileSync(join(rdir, f), "utf8")) as SignedReceipt])
  : [];
const liveReceipts = receipts.filter(([, r]) => LIVE_DATAPACKS.includes(r.datapack));
const total = (c: Record<string, number>) => Object.values(c).reduce((a, b) => a + b, 0);

console.log("From .data/:");
console.log(`  tally: ${usage ? `${total(usage.calls)} calls over ${Object.keys(usage.calls).length} tools, since ${usage.since}` : "none"}`);
console.log(`  fact pool: ${poolFacts ? poolFacts.length : 0} facts; recorded run: ${recorded ? "yes" : "no"}`);
console.log(`  receipts: ${liveReceipts.length} for the live demo's datapacks (copied), ${receipts.length - liveReceipts.length} others (left)`);

const st = new PgStore(url, { max: 2 });
await st.init();
const before = { tally: Object.keys((await st.usage()).calls).length, pool: (await st.getValue<unknown[] | null>("demo-pool", null)) !== null };
if (before.tally || before.pool) {
  console.log("The database already has a tally or a fact pool. Nothing copied, so nothing is counted twice.");
  await st.close();
  process.exit(1);
}
if (!GO) { console.log("Dry run: the database is empty and ready. Pass --go to copy."); await st.close(); process.exit(0); }

if (usage) {
  await st.addUsage(usage.calls);
  await st.pool.query("UPDATE unsay_demo_budget SET since = $1 WHERE id = 1", [usage.since]);
}
if (poolFacts) await st.putValue("demo-pool", poolFacts);
if (recorded) await st.putValue("demo-recorded", recorded);
for (const [id, r] of liveReceipts) await st.saveReceipt(id, r);

// Read back and compare. Postgres jsonb stores object keys in its own order, so values are
// compared in canonical form (keys sorted, as receipts are signed), and every receipt's signature
// is checked again against the public key in keys/.
const after = await st.usage();
const same = (a: unknown, b: unknown) => canonical(a) === canonical(b);
const pub = createPublicKey((JSON.parse(readFileSync(join(REPO, "keys", "unsay-public.json"), "utf8")) as { public_key_pem: string }).public_key_pem);
const sorted = (c: Record<string, number>) => Object.fromEntries(Object.entries(c).sort());
const checks = {
  tally: usage ? same(sorted(after.calls), sorted(usage.calls)) && Date.parse(after.since) === Date.parse(usage.since) : true,
  pool: same(await st.getValue("demo-pool", null), poolFacts),
  recorded: same(await st.getValue("demo-recorded", null), recorded),
  receipts: (await Promise.all(liveReceipts.map(async ([id, r]) => same(await st.loadReceipt(id), r)))).every(Boolean),
  signatures: (await Promise.all(liveReceipts.map(async ([id]) => { const back = await st.loadReceipt(id); return !!back && verifyReceipt(back, pub).signature; }))).every(Boolean),
};
console.log("Copied. Read back from the database:", checks);
await st.close();
process.exit(Object.values(checks).every(Boolean) ? 0 : 1);
