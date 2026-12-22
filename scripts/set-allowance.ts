// Stores a reading of the Meko portal in the production database: what the hackathon account has
// left, and when you read it. From then on the one tally counts from that moment.
//
//   npm run set-allowance -- --searches 912 --kb 975 --turns 890
//   npm run set-allowance -- --searches 912 --kb 975 --turns 890 --read-at 2026-12-23T09:15:00Z
//
// --searches  memory searches left;  --kb  knowledge searches left;  --turns  turns left.
// --read-at   when you read the portal (default: now). Calls made after that moment but before this
//             runs are already in the usage log, so they still count.
// --env       the file with DATABASE_URL (default .env.live). Only that line is read; never printed.
//
// It prints counts only: the reading, what the log says was used since it, what is left, and how
// far above the judges' floor (30 searches, 10 turns) that is.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { PgStore } from "../apps/web/lib/store/postgres.ts";
import { FLOOR, RUN_COST } from "../apps/web/lib/demo-budget.ts";

const REPO = join(import.meta.dirname, "..");
const args = process.argv.slice(2);
const flag = (n: string) => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1] : undefined);
const fail = (m: string) => { console.log(m); process.exit(1); };

const num = (n: string) => {
  const v = flag(n);
  if (v === undefined || !/^\d{1,7}$/.test(v)) fail(`Give --${n} as a whole number, as the portal shows it.`);
  return Number(v);
};
const a = { searches: num("searches"), kbSearches: num("kb"), turns: num("turns") };
const readAtText = flag("read-at");
const readAt = readAtText ? new Date(readAtText) : new Date();
if (Number.isNaN(readAt.getTime())) fail("--read-at must be a date and time, for example 2026-12-23T09:15:00Z.");
if (readAt.getTime() > Date.now() + 60_000) fail("--read-at is in the future.");

const envFile = flag("env") ?? ".env.live";
if (!/^\.env(\.[a-z0-9-]+)?$/.test(envFile) || !existsSync(join(REPO, envFile))) fail(`${envFile} is not in the repo folder.`);
const url = parseEnv(readFileSync(join(REPO, envFile), "utf8"))["DATABASE_URL"];
if (!url) fail(`${envFile} has no DATABASE_URL.`);

const st = new PgStore(url!, { max: 2, exitOnIdle: true });
await st.init();
const before = await st.allowance();
const r = await st.setAllowance(a, readAt);
await st.close();

const above = { searches: r.left.searches - FLOOR.searches, kbSearches: r.left.kbSearches - FLOOR.searches, turns: r.left.turns - FLOOR.turns };
const runs = Math.max(0, Math.min(
  Math.floor(above.searches / RUN_COST.searches), Math.floor(above.kbSearches / RUN_COST.kbSearches), Math.floor(above.turns / RUN_COST.turns)));
console.log(`Stored the reading of ${readAt.toISOString()}: ${a.searches} searches, ${a.kbSearches} knowledge searches, ${a.turns} turns left.`);
if (before) console.log(`It replaces the reading of ${before.readAt} (${before.searches} / ${before.kbSearches} / ${before.turns}).`);
console.log(`Used since then, from the usage log: ${r.used.searches} searches, ${r.used.kbSearches} knowledge searches, ${r.used.turns} turns.`);
console.log(`Left now: ${r.left.searches} searches, ${r.left.kbSearches} knowledge searches, ${r.left.turns} turns.`);
console.log(`Above the judges' floor: ${above.searches} searches, ${above.kbSearches} knowledge searches, ${above.turns} turns: room for about ${runs} live demo run(s) at their full reserved cost.`);
