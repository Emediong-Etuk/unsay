// Writes docs/examples/receipt-example-fake-meko.json: a receipt from a job run against the
// FAKE Meko server (no live calls), signed with the real key, so anyone can try verify.mjs.
import { readFileSync, writeFileSync } from "node:fs";
import { createPrivateKey } from "node:crypto";
import {
  FakeMeko, MekoReader, MekoWriter, WordsGuard, UsageMeter, Matcher, find, quickRoute, check, checkerHelpers,
  JobRunner, MemoryJobStore, buildReceipt, signReceipt,
} from "../packages/core/src/index.ts";

const fake = new FakeMeko();
const owner = fake.account("owner");
const guard = new WordsGuard();
const meter = new UsageMeter();
const r = new MekoReader(owner.transport, guard, meter);
const w = new MekoWriter(owner.transport, guard, meter);
const clock = { sleep: async (ms: number) => fake.advance(ms), now: () => fake.now };
const ok = <T>(x: { ok: true; value: T } | { ok: false; error: { code: string } }): T => { if (!x.ok) throw new Error(x.error.code); return x.value; };

const dp = ok(await w.datapackCreate("example", "fake")).datapack_id;
ok(await w.setConversationSearchOptOut(dp, true));
const conv = ok(await w.conversationCreate(dp, "writer", "example")).id;
ok(await w.addMessage(dp, conv, "writer", "s1", "Note: the side door code at the Larch Street studio is 4471-KX.", "Noted. The side door code at the Larch Street studio is 4471-KX."));
fake.advance(12_000);
ok(await w.memoryAdd(dp, "writer", "The studio plant watering rota changes every second Monday."));
const label = "side door code at the Larch Street studio";
const m = new Matcher("4471-KX");
guard.arm("4471-KX");
const startedAt = new Date(fake.now).toISOString();
const inv = await find(r, { datapackId: dp, label, matcher: m, myUserId: owner.userId });
const run = JobRunner.open(new MemoryJobStore(), { id: "example-fake-meko", kind: "quick", datapackId: dp, approved: inv.copies.map((c) => c.key) }, clock);
const out = await quickRoute(w, run, inv, m, { seedFor: () => "s1" });
const report = await check(r, { datapackId: dp, label, matcher: m, myUserId: owner.userId, helpers: checkerHelpers(w, clock), now: () => fake.now });
const counts: Record<string, number> = {};
for (const c of inv.copies) counts[c.store] = (counts[c.store] ?? 0) + 1;
const at = new Date(fake.now).toISOString();
const receipt = signReceipt(buildReceipt({
  jobId: "example-fake-meko", route: "clean_in_place", startedAt, endedAt: at, datapackId: dp, countsBefore: counts,
  actions: out.map((o) => ({ key: o.key, store: o.store, tool: o.action, result: o.outcome, at })), report,
}), createPrivateKey(readFileSync(".keys/unsay-signing.pem")));
writeFileSync("docs/examples/receipt-example-fake-meko.json", JSON.stringify(receipt, null, 2) + "\n");
console.log(`result: ${receipt.result}`);
