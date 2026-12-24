// The shared pieces of the hackathon-account runners (scripts/lib/hackathon-run.ts): creating with
// the agreed retries, using a datapack made by hand, the delete guard and the judges' floor.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createWithRetries, useHandMade, deleteRefusal, floorRefusal, ProductionCounter, CREATE_WAITS_MS, PROTECTED } from "../../../scripts/lib/hackathon-run.ts";
import { UsageMeter } from "../src/meko/usage.ts";
import { world, datapack, plant, val, WRITER } from "./helpers.ts";

const quiet = () => undefined;

test("a failed create is retried after 1, 5 and 15 minutes, with a list before each try and after each failure", async () => {
  const w0 = world();
  const t0 = w0.fake.now;
  const c = await createWithRetries(w0.r, w0.w, "unsay-move-1-old", "x", w0.clock, quiet, 3);
  assert.ok(c.id);
  assert.equal(c.attempts.length, 4);
  assert.deepEqual(c.attempts.map((a) => Date.parse(a.at) - t0), [0, 60_000, 360_000, 1_260_000]);
  assert.ok(c.attempts.slice(0, 3).every((a) => a.error?.code === "INTERNAL_ERROR" && typeof a.listed_after === "number"));
  assert.equal(w0.meter.counts["datapack_list"], 7); // 4 before, 3 after the failures
  assert.deepEqual(CREATE_WAITS_MS, [60_000, 300_000, 900_000]);
});

test("after 4 failed tries the create stops, and a name already taken is never created", async () => {
  const w0 = world();
  const c = await createWithRetries(w0.r, w0.w, "unsay-move-1-old", "x", w0.clock, quiet, 99);
  assert.equal(c.id, null);
  assert.equal(c.attempts.length, 4);
  assert.match(c.reason!, /failed 4 times/);
  await datapack(w0.w, "unsay-move-2-old", false);
  const before = w0.meter.counts["datapack_create"] ?? 0;
  const d = await createWithRetries(w0.r, w0.w, "unsay-move-2-old", "x", w0.clock, quiet);
  assert.equal(d.id, null);
  assert.match(d.reason!, /already exists/);
  assert.equal(w0.meter.counts["datapack_create"] ?? 0, before);
});

test("a hand-made datapack is used only if it is the only one with its name, empty, and (for an old one) search on", async () => {
  const w0 = world();
  const good = await datapack(w0.w, "unsay-comparison-old", false);
  assert.equal((await useHandMade(w0.r, "unsay-comparison-old", true, [])).id, good);
  await datapack(w0.w, "off-one", true);
  assert.match((await useHandMade(w0.r, "off-one", true, [])).reason!, /search on/);
  assert.ok((await useHandMade(w0.r, "off-one", false, [])).id);
  const full = await datapack(w0.w, "full-one", false);
  await plant(w0.w, full, "seed-1");
  assert.match((await useHandMade(w0.r, "full-one", true, [])).reason!, /holds conversations/);
  const mem = await datapack(w0.w, "mem-one", false);
  val(await w0.w.memoryAdd(mem, WRITER, "a harmless note about the rota"));
  assert.match((await useHandMade(w0.r, "mem-one", true, [])).reason!, /memories/);
  assert.match((await useHandMade(w0.r, "missing", true, [])).reason!, /no datapack is named/);
});

test("the delete guard allows only the named datapacks, by the ID listed with the name, and never a protected one", async () => {
  const w0 = world();
  const allowed = ["unsay-move-1-old", "unsay-comparison-old"];
  const a = await datapack(w0.w, "unsay-move-1-old", false);
  const log = await datapack(w0.w, "unsay-log", true);
  const other = await datapack(w0.w, "unsay-move-2-old", false);
  const printed: string[] = [];
  assert.equal(await deleteRefusal(w0.r, "unsay-move-1-old", a, allowed, (m) => printed.push(m)), null);
  assert.deepEqual(printed, [`About to delete: unsay-move-1-old (${a})`]);
  assert.match((await deleteRefusal(w0.r, "unsay-move-2-old", other, allowed, quiet))!, /not one of/);
  assert.match((await deleteRefusal(w0.r, "unsay-move-1-old", log, allowed, quiet))!, /is not/);
  assert.match((await deleteRefusal(w0.r, "unsay-log", log, [...allowed, "unsay-log"], quiet))!, /protected/);
  assert.match((await deleteRefusal(w0.r, "unsay-comparison-old", a, allowed, quiet))!, /is not/);
  for (const name of ["unsay-log", "unsay-phase0-delete-check", "meko_default_datapack", "unsay-phase0b-b1"]) {
    assert.ok(PROTECTED.includes(name) || /^unsay-phase0b/.test(name));
    assert.match((await deleteRefusal(w0.r, name, a, [...allowed, name], quiet))!, /protected/);
  }
});

test("the judges' floor: a run starts only if the reading, minus its whole stop limits, leaves 400 searches and 300 turns", () => {
  const s = (searches: number, kb: number, turns: number) => ({ readAt: "x", allowance: { searches: 5000, kbSearches: 5000, turns: 10000 }, used: { searches: 0, kbSearches: 0, turns: 0 }, left: { searches, kbSearches: kb, turns } });
  const lim = { searches: 305, turns: 52, memoryAdds: 25 };
  assert.equal(floorRefusal(s(705, 705, 352), lim), null);
  assert.match(floorRefusal(s(704, 4000, 4000), lim)!, /judges/);
  assert.match(floorRefusal(s(4000, 704, 4000), lim)!, /judges/);
  assert.match(floorRefusal(s(4000, 4000, 351), lim)!, /judges/);
  assert.match(floorRefusal(null, lim)!, /no portal reading/);
});

test("the production counter counts each call once, retries a failed count, and keeps what it could not count", async () => {
  const m = new UsageMeter();
  m.charge("context_search"); m.charge("context_search"); m.charge("memory_add");
  const got: Record<string, number>[] = [];
  let fail = 2;
  const c = new ProductionCounter(m, async (x) => { if (fail-- > 0) throw new Error("ENOTFOUND"); got.push(x); }, {}, true);
  assert.equal(await c.flush(), true);
  m.charge("context_search");
  assert.equal(await c.flush(), true);
  assert.deepEqual(got, [{ context_search: 2, memory_add: 1 }, { context_search: 1 }]);
  const dead = new ProductionCounter(m, async () => { throw new Error("ENOTFOUND"); }, {}, true);
  assert.equal(await dead.flush(), false);
  assert.deepEqual(dead.pending(), { context_search: 3, memory_add: 1 });
});
