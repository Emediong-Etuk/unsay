// Counts the Meko calls of one quick-route job (Finder, Remover, full Checker) on the fake Meko
// server, to plan the 50 live jobs.  node scripts/plan/quick-cost-fake.ts
import { find } from "../../packages/core/src/finder.ts";
import { quickRoute } from "../../packages/core/src/remover.ts";
import { check } from "../../packages/core/src/checker.ts";
import { checkerHelpers } from "../../packages/core/src/checker-helpers.ts";
import { JobRunner, MemoryJobStore } from "../../packages/core/src/job.ts";
import { Matcher } from "../../packages/core/src/matcher.ts";
import { world, datapack, plant, val, LABEL, VALUE, WRITER } from "../../packages/core/test/helpers.ts";

const w0 = world();
await datapack(w0.w, "other", true);
const dp = await datapack(w0.w, "pack", true);
const f = await plant(w0.w, dp, "a");
w0.fake.advance(12_000);
for (let i = 0; i < 3; i++) val(await w0.w.memoryAdd(dp, WRITER, `Harmless kept note number ${i + 1} about the allotment rota`));
const setup = { ...w0.meter.counts };
const m = new Matcher(VALUE);
const inv = await find(w0.r, { datapackId: dp, label: LABEL, matcher: m, myUserId: w0.owner.userId });
const afterFind = { ...w0.meter.counts };
const run = JobRunner.open(new MemoryJobStore(), { id: "q", kind: "quick", datapackId: dp, approved: inv.copies.map((c) => c.key) }, w0.clock);
await quickRoute(w0.w, run, inv, m, { seedFor: () => f.seed });
const afterRemove = { ...w0.meter.counts };
const rep = await check(w0.r, { datapackId: dp, label: LABEL, matcher: m, myUserId: w0.owner.userId, helpers: checkerHelpers(w0.w, w0.clock), now: () => w0.fake.now });
const end = { ...w0.meter.counts };
const S = ["context_search", "memory_search", "knowledgebase_search"], T = ["conversation_add_message"];
const diff = (a: Record<string, number>, b: Record<string, number>) => Object.fromEntries(Object.keys(b).map((k) => [k, b[k]! - (a[k] ?? 0)]).filter(([, v]) => v));
const sum = (o: Record<string, number>, ks: string[]) => ks.reduce((n, k) => n + (o[k] ?? 0), 0);
const parts = { planting: diff({}, setup), finder: diff(setup, afterFind), remover: diff(afterFind, afterRemove), checker: diff(afterRemove, end) };
console.log(JSON.stringify({ result: rep.overall, ...Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, { searches: sum(v, S), turns: sum(v, T), calls: v }])) }, null, 1));
