import { test } from "node:test";
import assert from "node:assert/strict";
import { find } from "../src/finder.ts";
import { chooseRoute, probeQuestions, probeIndex } from "../src/route.ts";
import { Matcher } from "../src/matcher.ts";
import { world, datapack, plant, val, has, VALUE, LABEL, WRITER } from "./helpers.ts";

test("finder lists every copy: memory, stored message, promoted memory, file, and a deleted conversation still in search", async () => {
  const { fake, owner, r, w } = world();
  const dp = await datapack(w, "find", false);
  const a = await plant(w, dp, "a");
  const b = await plant(w, dp, "b");
  fake.advance(12_000);
  const mems = val(await r.memoryPage(dp, 1)).rows;
  val(await w.memoryPromote(dp, [mems.find((x) => x.conversation_id === b.conv)!.id], WRITER));
  fake.addKnowledgeFile(dp, `Gate codes. The ${LABEL} is ${VALUE}. Change it monthly.`);
  const c = await plant(w, dp, "c");
  val(await w.conversationDelete(dp, c.conv, WRITER));
  fake.advance(3 * 3600_000); // deleted conversation leaves the list, stays in search

  const inv = await find(r, { datapackId: dp, label: LABEL, matcher: new Matcher(VALUE), myUserId: owner.userId });
  const by = (s: string) => inv.copies.filter((x) => x.store === s);
  assert.equal(by("memory").length, 2, "memories of a and c");
  assert.equal(by("promoted").length, 1);
  assert.equal(by("conversation").length, 2, "messages a and b (c is no longer listed)");
  assert.ok(by("conversation").every((x) => x.fields.includes("input") && x.fields.includes("output")));
  assert.equal(by("knowledge_base").length, 1, "the file, not the promoted memory twice");
  assert.equal(by("search_only").length, 1, "deleted conversation still in search");
  assert.equal(by("search_only")[0]!.conversationId, c.conv);
  assert.ok(inv.copies.every((x) => !x.preview.includes(VALUE) && x.preview.includes("•••")), "previews hide the words");
  assert.ok(inv.copies.every((x) => !has(x.key)), "keys never hold the words");
  assert.deepEqual(inv.stores.map((s) => [s.store, s.status]), [["memory", "listed"], ["promoted", "listed"], ["conversation", "listed"], ["knowledge_base", "searched"], ["search", "searched"]]);
  void a;
});

test("finder: with search off, stored messages are 'on file, not searchable'", async () => {
  const { owner, r, w } = world();
  const dp = await datapack(w, "off", true);
  await plant(w, dp, "a");
  const inv = await find(r, { datapackId: dp, label: LABEL, matcher: new Matcher(VALUE), myUserId: owner.userId });
  const conv = inv.copies.filter((c) => c.store === "conversation");
  assert.equal(conv.length, 1);
  assert.equal(conv[0]!.searchable, false);
  assert.equal(inv.optOut, true);
});

test("finder: totals that change while paging are read again; a store that fails is Can't tell", async () => {
  const { fake, owner, r, w } = world();
  const dp = await datapack(w, "paging", true);
  for (let i = 0; i < 150; i++) val(await w.memoryAdd(dp, WRITER, `Unrelated note ${i} about the allotment rota`));
  fake.faults.totalsChangeDuringPaging = true;
  const inv = await find(r, { datapackId: dp, label: LABEL, matcher: new Matcher(VALUE), myUserId: owner.userId });
  const mem = inv.stores.find((s) => s.store === "memory")!;
  assert.equal(mem.status, "listed", "second read matched its total");
  assert.equal(mem.read, 151);

  fake.faults.silentStoreFailure.add("knowledge_base");
  const inv2 = await find(r, { datapackId: dp, label: LABEL, matcher: new Matcher(VALUE), myUserId: owner.userId });
  assert.equal(inv2.stores.find((s) => s.store === "knowledge_base")!.status, "cant_tell");
});

test("finder: a teammate's memory is marked as theirs; more than 25 copies asks to be more specific", async () => {
  const { fake, owner, r, w, client } = world();
  const dp = await datapack(w, "team", true);
  const mate = fake.account("mate");
  fake.addMember(dp, mate.userId, "contributor");
  val(await client(mate.transport).w.memoryAdd(dp, "mate_agent", `The ${LABEL} is ${VALUE}`));
  for (let i = 0; i < 25; i++) val(await w.memoryAdd(dp, WRITER, `Copy ${i}: the ${LABEL} is ${VALUE}`));
  const inv = await find(r, { datapackId: dp, label: LABEL, matcher: new Matcher(VALUE), myUserId: owner.userId });
  assert.equal(inv.copies.filter((c) => c.author === "teammate").length, 1);
  assert.equal(inv.tooMany, true);
});

test("finder never sends the words: the guard is armed and nothing is blocked", async () => {
  const { guard, owner, r, w, fake } = world();
  const dp = await datapack(w, "guarded", false);
  await plant(w, dp, "a");
  guard.arm(VALUE);
  await find(r, { datapackId: dp, label: LABEL, matcher: new Matcher(VALUE), myUserId: owner.userId });
  const sent = JSON.stringify(fake.callLog.filter((c) => c.user === owner.userId && c.name !== "conversation_add_message"));
  assert.equal(has(sent), false);
});

test("route: search hit or indexed conversations mean move; search off and no hits mean clean in place", () => {
  const base = { optOut: true, conversations: 3, labelSearchHits: 0, probeQuestions: 3, probeHits: 0 };
  assert.equal(chooseRoute(base).route, "clean_in_place");
  assert.equal(chooseRoute({ ...base, labelSearchHits: 1 }).route, "move");
  assert.equal(chooseRoute({ ...base, probeHits: 2 }).route, "move");
  assert.equal(chooseRoute({ ...base, optOut: false }).route, "move");
  assert.equal(chooseRoute({ ...base, optOut: null }).route, "move");
  assert.equal(chooseRoute({ ...base, probeHits: null }).route, "move", "unsure");
  assert.equal(chooseRoute({ ...base, conversations: 0, probeQuestions: 0, probeHits: null }).route, "clean_in_place");
  assert.match(chooseRoute({ ...base, labelSearchHits: 1 }).reason, /search index/);
});

test("route: probe questions come from the datapack's own subjects and never contain the words", async () => {
  const { r, w } = world();
  const dp = await datapack(w, "probe", false);
  await plant(w, dp, "a");
  await plant(w, dp, "b", "spare key location at the Fennel Road office", "MX4-TB7R");
  const convs = val(await r.conversationList(dp)).conversations;
  const qs = probeQuestions(convs, new Matcher(VALUE));
  assert.ok(qs.length >= 1);
  assert.ok(qs.every((q) => !has(q)));
  const hits = await probeIndex(r, dp, qs);
  assert.ok(hits !== null && hits > 0, "search on: subjects come back from the index");

  const off = await datapack(w, "probe-off", true);
  await plant(w, off, "c");
  const hitsOff = await probeIndex(r, off, probeQuestions(val(await r.conversationList(off)).conversations, new Matcher("ZZZZ-0000")));
  assert.equal(hitsOff, 0);
});

test("passages() reads Meko's live knowledgebase_search reply (shape recorded 18 Dec 2026)", async () => {
  const { passages } = await import("../src/finder.ts");
  const live = { results: [{ id: "feeb793c-011e-4b68-b5d8-f8a3fdd5cca2", chunk_text: "User noted that the reservation number for the Saltmarsh dinner is on file.", document_id: "d4c1ae10-d075-7609-b6ba-12a5060e2d83", metadata_filters: { source: "memory", agent_id: "unsay_phase0b_writer", memory_id: "73440b7c-0cf8-48cb-b2a9-4b41fe3e1bbe" }, distance: 1.03, match_type: "hybrid", rank: 0.06, rerank_score: 0.99 }], count: 1 };
  const ps = passages(live);
  assert.equal(ps.length, 1);
  assert.equal(ps[0]!.id, "73440b7c-0cf8-48cb-b2a9-4b41fe3e1bbe", "a promoted memory is known by its memory id");
  assert.match(ps[0]!.text, /Saltmarsh/);
});

test("routeHint: what each datapack needs, without searches", async () => {
  const { routeHint } = await import("../src/route.ts");
  const h = (name: string, grant: string, optOut: boolean | null, ownedCount = 4) => routeHint({ name, grant, optOut, ownedCount }).kind;
  assert.equal(h("notes", "viewer", true), "check_only");
  assert.equal(h("notes", "owner", true), "quick");
  assert.equal(h("meko_default_datapack", "owner", true), "quick", "search off: cleaning in place works even here");
  assert.equal(h("meko_default_datapack", "owner", false), "cant_fix");
  assert.equal(h("meko_default_datapack", "owner", null), "cant_fix");
  assert.equal(h("notes", "owner", false, 1), "cant_fix", "the last datapack cannot be deleted");
  assert.equal(h("notes", "owner", false), "quick_or_move");
  assert.equal(h("notes", "owner", null), "unknown");
});
