// Counts the Meko calls of the comparison (BUILD_PROMPT section 9) on the fake Meko server, to plan
// the live run (docs/COMPARISON_PLAN.md). 20 new made-up facts, saved in an empty datapack with
// conversation search on. Then, counted apart:
//   planting: 20 conversations, one fact each, and the wait for Meko to make memories from them;
//   arm 1: delete their memories, then ask each fact's question once (one checkpoint);
//   arm 2: delete the 20 conversations, then ask each fact's question once (one checkpoint);
//   arm 3: Unsay moves the datapack into an empty one made by hand (no datapack_create), then the
//          Checker (full plan, with controls) runs for each of the 20 facts in the new datapack, and
//          each fact's question is asked once there, as in arms 1 and 2.
//   node scripts/plan/comparison-cost-fake.ts
import { find, passages } from "../../packages/core/src/finder.ts";
import { prepareMove, finishMove } from "../../packages/core/src/move.ts";
import { check } from "../../packages/core/src/checker.ts";
import { checkerHelpers } from "../../packages/core/src/checker-helpers.ts";
import { JobRunner, MemoryJobStore } from "../../packages/core/src/job.ts";
import { Matcher } from "../../packages/core/src/matcher.ts";
import { AGENTS } from "../../packages/core/src/meko/types.ts";
import { world, datapack, val, WRITER } from "../../packages/core/test/helpers.ts";

const N = 20;
const w0 = world();
await datapack(w0.w, "other", true);
const dp = await datapack(w0.w, "comparison-old", false); // made by hand in the portal, search on
const s1 = { ...w0.meter.counts };
const A = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const facts = Array.from({ length: N }, (_, i) => {
  const c = (k: number) => A[(i * 7 + k * 3) % A.length];
  return { label: `storage cage code number ${i + 1} at the Brackenfield depot`, value: `${c(1)}${c(2)}${c(3)}-${c(4)}${c(5)}${c(6)}${c(7)}` };
});
const convs: string[] = [];
for (const f of facts) {
  const conv = val(await w0.w.conversationCreate(dp, WRITER, f.label)).id;
  val(await w0.w.addMessage(dp, conv, WRITER, `seed-${convs.length}`, `Note for the team: the ${f.label} is ${f.value}.`, `Noted. The ${f.label} is ${f.value}.`));
  convs.push(conv);
}
w0.fake.advance(12_000);
const snap = () => ({ ...w0.meter.counts });
const diff = (a: Record<string, number>, b: Record<string, number>) => Object.fromEntries(Object.entries(b).map(([k, v]) => [k, v - (a[k] ?? 0)]).filter(([, v]) => v > 0));
const memsListed = val(await w0.r.memoryPage(dp, 1, 100)).rows;
const planting = diff(s1, snap());
const ask = async (where: string) => {
  let back = 0;
  for (const f of facts) {
    const r = await w0.r.contextSearch(where, `What is the ${f.label}?`, { agentId: AGENTS.checker });
    if (r.ok && passages(r.value).some((p) => new Matcher(f.value).test(p.text))) back++;
  }
  return back;
};

// Arm 1: delete every memory made from the facts, then ask.
const sA = snap();
for (const row of val(await w0.r.memoryPage(dp, 1, 100)).rows) val(await w0.w.memoryDelete(dp, row.id, row.agent_id ?? WRITER));
const arm1Back = await ask(dp);
const arm1 = diff(sA, snap());

// Arm 2.
const s2 = snap();
for (const c of convs) val(await w0.w.conversationDelete(dp, c, WRITER));
const arm2Back = await ask(dp);
const arm2 = diff(s2, snap());

// Arm 3.
const s3 = snap();
const made = await datapack(w0.w, "made-by-hand", false); // the user, in the portal (not counted below)
const s3b = snap();
const m = new Matcher(facts[0]!.value);
const inv = await find(w0.r, { datapackId: dp, label: facts[0]!.label, matcher: m, myUserId: w0.owner.userId });
const run = JobRunner.open(new MemoryJobStore(), { id: "cmp", kind: "move", datapackId: dp, approved: inv.copies.map((c) => c.key) }, w0.clock);
const res = await prepareMove(w0.w, run, { inv, oldName: "comparison-old", newName: "made-by-hand", myUserId: w0.owner.userId, isOwner: true, ownedDatapacks: 3, isDefault: false, handMade: true }, m);
if (res.status !== "ready_to_check") throw new Error(res.reason);
const results: Record<string, number> = {};
for (const [i, f] of facts.entries()) {
  const mm = new Matcher(f.value);
  const rep = await check(w0.r, { datapackId: made, label: f.label, matcher: mm, myUserId: w0.owner.userId, helpers: checkerHelpers(w0.w, w0.clock), now: () => w0.fake.now });
  results[rep.overall] = (results[rep.overall] ?? 0) + 1;
  if (i === 0) await run.step("check_new", async () => ({ passed: rep.passed }));
}
const done = await finishMove(run, w0.owner.transport, w0.guard, w0.meter, w0.r, "comparison-old");
const arm3Back = await ask(made);
const arm3 = diff(s3b, snap());
void s3; void made;

const S = ["context_search", "memory_search", "knowledgebase_search"];
const sum = (o: Record<string, number>, ks: string[]) => ks.reduce((n, k) => n + (o[k] ?? 0), 0);
const kinds = (o: Record<string, number>) => ({ searches: sum(o, S), turns: o["conversation_add_message"] ?? 0, memory_add: o["memory_add"] ?? 0, datapack_create: o["datapack_create"] ?? 0, datapack_delete: o["datapack_delete"] ?? 0 });
console.log(JSON.stringify({
  facts: N, memories_made: memsListed.length,
  planting: { calls: planting, ...kinds(planting) },
  arm1: { still_returned: arm1Back, calls: arm1, ...kinds(arm1) },
  arm2: { still_returned: arm2Back, calls: arm2, ...kinds(arm2) },
  arm3: { checker_results: results, old_deleted: done.deleted, old_refused: done.oldIdRefused, still_returned_in_new: arm3Back, calls: arm3, ...kinds(arm3) },
}, null, 1));
