// The lessons in unsay-log (section 6.6), and the owner's approval to promote them.
//   npm run lessons                 lists the lessons and the timing rule they support (no change)
//   npm run lessons -- --approve    promotes them to the log's shared knowledge base
// A lesson is promoted only after it holds in 3 jobs and the owner approves: --approve is that
// approval, and it refuses with fewer than 3. Uses MEKO_API_KEY from .env, the hackathon account,
// so the calls go into the one production tally. Lists and promotes only: no search, no turn.
// Until unsay-log exists (finding 19) it says so and stops.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { McpTransport, MekoWriter, WordsGuard, UsageMeter, UnsayLog, LESSONS_NEEDED, waitFromLessons } from "../packages/core/src/index.ts";

const REPO = join(import.meta.dirname, "..");
const approve = process.argv.includes("--approve");
if (existsSync(join(REPO, ".env"))) process.loadEnvFile(join(REPO, ".env"));
const key = process.env["MEKO_API_KEY"];
if (!key) { console.log("MEKO_API_KEY is not in .env."); process.exit(1); }
const { countOnProduction, closeProductionCount, productionUrl } = await import("../apps/web/lib/store/count.ts");
if (!productionUrl()) { console.log("No .env.live: the calls could not be counted, so nothing was run."); process.exit(1); }

const meter = new UsageMeter({ searches: 0, turns: 0 });
const t = new McpTransport({ apiKey: key });
try {
  const log = await UnsayLog.open(new MekoWriter(t, new WordsGuard(), meter));
  if (!log) { console.log("unsay-log does not exist yet (finding 19): no lessons to show."); process.exit(0); }
  const lessons = await log.lessons();
  console.log(`${lessons.length} lesson(s) in unsay-log.`);
  for (const l of lessons) console.log(`  job ${l.job}: extraction finished ${l.extractionMs / 1000} s after the message was saved`);
  console.log(waitFromLessons(lessons).because);
  if (approve) {
    if (lessons.length < LESSONS_NEEDED) { console.log(`Not promoted: a lesson needs ${LESSONS_NEEDED} jobs.`); process.exit(1); }
    await log.promote(lessons.map((l) => l.memoryId!).filter(Boolean));
    console.log(`Promoted ${lessons.length} lesson(s) to unsay-log's shared knowledge base.`);
  }
} finally {
  if (Object.keys(meter.counts).length) await countOnProduction({ ...meter.counts }, "script").catch(() => console.log("The calls could not be counted on production."));
  await closeProductionCount();
  await t.close?.().catch(() => undefined);
}
