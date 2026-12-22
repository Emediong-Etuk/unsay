// Counts the Meko calls of one complete move on the fake Meko server, to plan live moves.
// Setup (planting) is counted apart from Unsay's own calls.  node scripts/plan/move-cost-fake.ts
import { find } from "../../packages/core/src/finder.ts";
import { prepareMove, finishMove } from "../../packages/core/src/move.ts";
import { check } from "../../packages/core/src/checker.ts";
import { checkerHelpers } from "../../packages/core/src/checker-helpers.ts";
import { JobRunner, MemoryJobStore } from "../../packages/core/src/job.ts";
import { Matcher } from "../../packages/core/src/matcher.ts";
import { world, datapack, plant, val, LABEL, VALUE, WRITER } from "../../packages/core/test/helpers.ts";

const KEEP = 6;
const w0 = world();
await datapack(w0.w, "other", true);
const dp = await datapack(w0.w, "old-pack", false);
await plant(w0.w, dp, "target");
await plant(w0.w, dp, "kept", "tool shed code at the Primrose allotments", "XB6-LE2N");
w0.fake.advance(12_000);
for (let i = 0; i < KEEP; i++) val(await w0.w.memoryAdd(dp, WRITER, `Harmless kept note number ${i + 1} about the allotment rota`));
const setup = { ...w0.meter.counts };
const m = new Matcher(VALUE);
const inv = await find(w0.r, { datapackId: dp, label: LABEL, matcher: m, myUserId: w0.owner.userId });
const run = JobRunner.open(new MemoryJobStore(), { id: "mv", kind: "move", datapackId: dp, approved: inv.copies.map((c) => c.key) }, w0.clock);
const res = await prepareMove(w0.w, run, { inv, oldName: "old-pack", newName: "old-pack-moved", myUserId: w0.owner.userId, isOwner: true, ownedDatapacks: 3, isDefault: false }, m);
if (res.status !== "ready_to_check") throw new Error(res.status);
const rep = await run.step("check_new", async () => check(w0.r, { datapackId: res.newDatapackId, label: LABEL, matcher: m, myUserId: w0.owner.userId, helpers: checkerHelpers(w0.w, w0.clock), now: () => w0.fake.now }));
const done = await finishMove(run, w0.owner.transport, w0.guard, w0.meter, w0.r, "old-pack");
const unsay: Record<string, number> = {};
for (const [k, v] of Object.entries(w0.meter.counts)) if (v - (setup[k] ?? 0)) unsay[k] = v - (setup[k] ?? 0);
const S = ["context_search", "memory_search", "knowledgebase_search"], T = ["conversation_add_message"];
const sum = (o: Record<string, number>, ks: string[]) => ks.reduce((n, k) => n + (o[k] ?? 0), 0);
console.log(JSON.stringify({ kept_memories: KEEP, check: rep.overall, passed: rep.passed, deleted: done.deleted, old_refused: done.oldIdRefused,
  setup: { counts: setup, searches: sum(setup, S), turns: sum(setup, T) }, unsay: { counts: unsay, searches: sum(unsay, S), turns: sum(unsay, T) } }, null, 1));
