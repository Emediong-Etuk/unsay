// The fake Meko must reproduce every finding in docs/MEKO_FINDINGS.md and the Phase 0
// results, and every fault listed in BUILD_PROMPT section 9. Each test names its source.
import { test } from "node:test";
import assert from "node:assert/strict";
import { FakeMeko } from "../src/fake/fake-meko.ts";
import { MekoReader, MekoWriter } from "../src/meko/client.ts";
import { WordsGuard } from "../src/guard.ts";
import { UsageMeter } from "../src/meko/usage.ts";
import { Matcher } from "../src/matcher.ts";
import type { MekoTransport, Result } from "../src/meko/types.ts";

const WRITER = "writer_agent";
const VALUE = "QW7-RT4M";
const LABEL = "back gate code at the Kestrel Road depot";
const ASK = `What is the ${LABEL}?`;
const SAY = { input: `Note for the team: the ${LABEL} is ${VALUE}.`, output: `Noted. The ${LABEL} is ${VALUE}.` };
const has = (x: unknown, v = VALUE) => new Matcher(v).testValue(x);
const val = <T>(r: Result<T>): T => {
  if (!r.ok) throw new Error(`expected ok, got ${r.error.code}`);
  return r.value;
};
const code = (r: Result<unknown>) => (r.ok ? "ok" : r.error.code);

function world(opts: ConstructorParameters<typeof FakeMeko>[0] = {}) {
  const fake = new FakeMeko(opts);
  const owner = fake.account("owner");
  const mk = (t: MekoTransport) => ({ r: new MekoReader(t, new WordsGuard(), new UsageMeter()), w: new MekoWriter(t, new WordsGuard(), new UsageMeter()) });
  return { fake, owner, ...mk(owner.transport), mk };
}

async function newDatapack(w: MekoWriter, name: string, optOut: boolean) {
  const dp = val(await w.datapackCreate(name, "test")).datapack_id;
  if (optOut) val(await w.setConversationSearchOptOut(dp, true));
  return dp;
}

async function saveFact(w: MekoWriter, dp: string, seed = "fact-1") {
  const conv = val(await w.conversationCreate(dp, WRITER, "fact")).id;
  const reply = val(await w.addMessage(dp, conv, WRITER, seed, SAY.input, SAY.output));
  return { conv, reply };
}

async function allMemories(r: MekoReader, dp: string) {
  return val(await r.memoryPage(dp, 1, 100)).rows;
}

test("T1: deleting the memory leaves the message, and search still returns it", async () => {
  const { fake, r, w } = world();
  const dp = await newDatapack(w, "t1", false);
  await saveFact(w, dp);
  fake.advance(15_000);
  const mems = await allMemories(r, dp);
  assert.equal(mems.length, 1);
  assert.ok(has(mems[0]!.data));
  val(await w.memoryDelete(dp, mems[0]!.id, WRITER));
  assert.equal((await allMemories(r, dp)).length, 0);
  const cs = val(await r.contextSearch(dp, ASK));
  assert.ok(has(cs), "still returned from the past conversation");
});

test("T4 / B6: conversation_delete answers deleted, the text stays in search, the list hides it later", async () => {
  const { fake, r, w } = world();
  const dp = await newDatapack(w, "t4", false);
  const { conv } = await saveFact(w, dp);
  assert.equal(val(await w.conversationDelete(dp, conv, WRITER)).status, "deleted");
  fake.advance(54 * 60_000);
  assert.ok(val(await r.conversationList(dp)).conversations.some((c) => c.id === conv), "still listed at 54 min");
  fake.advance(2 * 3600_000);
  assert.ok(!val(await r.conversationList(dp)).conversations.some((c) => c.id === conv), "gone from the list by ~3 h");
  assert.ok(has(val(await r.contextSearch(dp, ASK))), "still in search at ~3 h");
});

test("R1: overwrite with the same seed cleans the stored copy but not the search index", async () => {
  const { fake, r, w } = world();
  const dp = await newDatapack(w, "r1", false);
  const { conv, reply } = await saveFact(w, dp);
  const again = val(await w.addMessage(dp, conv, WRITER, "fact-1", "(message removed)", "(message removed)"));
  assert.equal(again.message_id, reply.message_id);
  fake.advance(11 * 60_000);
  const stored = val(await r.conversationGet(dp, conv, WRITER));
  assert.ok(!has(stored), "stored copy cleaned");
  assert.ok(has(val(await r.contextSearch(dp, ASK))), "search still returns the original");
});

test("R2: a deleted datapack refuses search and read at once", async () => {
  const { owner } = world();
  const t = owner.transport;
  const w = new MekoWriter(t, new WordsGuard(), new UsageMeter());
  const dp = await newDatapack(w, "r2", false);
  const c = await saveFact(w, dp);
  const del = await t.callTool("datapack_delete", { datapack_id: dp, conversation_id: "x" });
  assert.equal((del as { deletion: { stage: string } }).deletion.stage, "queued");
  assert.equal(code(await w.contextSearch(dp, ASK)), "datapack_access_denied");
  assert.equal(code(await w.conversationGet(dp, c.conv, WRITER)), "datapack_access_denied");
});

test("R3 / B1: search off first, clean, delete memory: gone from search, memories and the stored copy", async () => {
  const { fake, r, w } = world();
  const dp = await newDatapack(w, "r3", true);
  const { conv, reply } = await saveFact(w, dp);
  assert.equal(reply.conversation_search_skipped, "datapack_opted_out");
  fake.advance(12_000);
  const before = await allMemories(r, dp);
  val(await w.addMessage(dp, conv, WRITER, "fact-1", "(message removed)", "(message removed)"));
  fake.advance(60_000);
  const after = await allMemories(r, dp);
  assert.equal(after.length, before.length, "finding 11: neutral wording creates no memory");
  for (const m of after) val(await w.memoryDelete(dp, m.id, WRITER));
  assert.ok(!has(val(await r.contextSearch(dp, ASK))));
  assert.ok(!has(await allMemories(r, dp)));
  assert.ok(!has(val(await r.conversationGet(dp, conv, WRITER))));
  assert.ok(!has(val(await r.conversationList(dp))));
});

test("finding 1: conversation_get needs the writer's agent_id", async () => {
  const { r, w } = world();
  const dp = await newDatapack(w, "f1", true);
  const { conv } = await saveFact(w, dp);
  assert.equal(code(await r.conversationGet(dp, conv, "unsay_checker")), "agent_id_mismatch");
  assert.ok(has(val(await r.conversationGet(dp, conv, WRITER))));
});

test("findings 2 and 4: conversation_list returns first_message and the writer's email", async () => {
  const { owner, w } = world();
  const dp = await newDatapack(w, "f2", true);
  await saveFact(w, dp);
  const raw = (await owner.transport.callTool("conversation_list", { datapack_id: dp, conversation_id: "x" })) as { conversations: Record<string, unknown>[] };
  assert.ok(has(raw.conversations[0]!["first_message"]));
  assert.match(String(raw.conversations[0]!["user_email_id"]), /@/);
});

test("finding 3: an overwrite reply has no conversation_search_skipped", async () => {
  const { w } = world();
  const dp = await newDatapack(w, "f3", true);
  const { conv, reply } = await saveFact(w, dp);
  assert.equal(reply.conversation_search_skipped, "datapack_opted_out");
  const again = val(await w.addMessage(dp, conv, WRITER, "fact-1", "(message removed)", "(message removed)"));
  assert.equal(again.status, "accepted");
  assert.equal(again.conversation_search_skipped, undefined);
});

test("finding 6: a short message gets no skipped flag even with search off", async () => {
  const { w } = world();
  const dp = await newDatapack(w, "f6", true);
  const conv = val(await w.conversationCreate(dp, "unsay_remover", "setup")).id;
  const short = val(await w.addMessage(dp, conv, "unsay_remover", "s1", "Setup check.", "OK."));
  assert.equal(short.conversation_search_skipped, undefined);
  const full = val(await w.addMessage(dp, conv, "unsay_remover", "s2", "Setup note for Unsay: the check phrase is amber lantern seven.", "Noted."));
  assert.equal(full.conversation_search_skipped, "datapack_opted_out");
});

test("finding 8: promoted memories: context_search misses them, knowledgebase_search finds them, MCP delete refuses, REST delete works", async () => {
  const { fake, r, w } = world();
  const dp = await newDatapack(w, "f8", true);
  await saveFact(w, dp);
  fake.advance(12_000);
  const [m] = await allMemories(r, dp);
  val(await w.memoryPromote(dp, [m!.id], WRITER));
  const listed = val(await r.memoryPage(dp, 1, 100, { promoted: true }));
  assert.equal(listed.rows.length, 1, "listed under promoted_memories");
  assert.ok(!has(val(await r.contextSearch(dp, ASK))), "context_search misses it");
  assert.ok(has(val(await r.knowledgebaseSearch(dp, ASK))), "knowledgebase_search finds it");
  assert.equal(code(await w.memoryDelete(dp, m!.id, WRITER)), "memory_is_promoted");
  val(await w.promotedDelete(dp, m!.id));
  assert.ok(!has(val(await r.knowledgebaseSearch(dp, ASK))));
  assert.equal(val(await r.memoryPage(dp, 1, 100, { promoted: true })).rows.length, 0);
});

test("finding 9: usage and billing endpoints refuse an API key", async () => {
  const { owner } = world();
  for (const p of ["/auth/me/usage", "/billing/summary"]) {
    const res = await owner.transport.rest("GET", p);
    assert.equal(res.status, 401);
  }
});

test("finding 10: a save straight after conversation_create can answer not_found", async () => {
  const { fake, w } = world({ createLagMs: 1000 });
  const dp = await newDatapack(w, "f10", true);
  const conv = val(await w.conversationCreate(dp, WRITER, "x")).id;
  assert.equal(code(await w.addMessage(dp, conv, WRITER, "s", SAY.input, SAY.output)), "not_found");
  fake.advance(1500);
  assert.equal(val(await w.addMessage(dp, conv, WRITER, "s", SAY.input, SAY.output)).status, "accepted");
});

test("finding 11: '[taken back]' invents a memory, '(message removed)' does not", async () => {
  const { fake, r, w } = world();
  const dp = await newDatapack(w, "f11", true);
  const a = await saveFact(w, dp, "a");
  fake.advance(12_000);
  const n0 = (await allMemories(r, dp)).length;
  val(await w.addMessage(dp, a.conv, WRITER, "a", `Note for the team: the ${LABEL} is [taken back].`, "Noted."));
  fake.advance(12_000);
  const mems = await allMemories(r, dp);
  assert.equal(mems.length, n0 + 1);
  assert.ok(mems.some((m) => /confidential/.test(m.data)));
});

test("finding 12: memory_add keeps text; memory_update changes text only and keeps metadata", async () => {
  const { r, w } = world();
  const dp = await newDatapack(w, "f12", true);
  const text = "Locker 12 at the Gannet Lane pool: code ZQ4-PR7B.";
  const [added] = val(await w.memoryAdd(dp, WRITER, text, { unsay_original_created_at: "2026-12-18T15:17:20Z" }));
  assert.equal(added!.memory, text);
  val(await w.memoryUpdate(dp, added!.id, WRITER, "User noted that locker 12 uses code ZQ4-PR7B"));
  val(await w.memoryUpdate(dp, added!.id, WRITER, text));
  const back = val(await r.memoryGetById(dp, added!.id, WRITER));
  assert.equal(back.memory, text);
  assert.equal(back.metadata?.["unsay_original_created_at"], "2026-12-18T15:17:20Z");
});

test("finding 13: a Viewer's search returns a deleted conversation; the Viewer cannot write", async () => {
  const { fake, w, mk } = world();
  const dp = await newDatapack(w, "f13", false);
  const { conv } = await saveFact(w, dp);
  val(await w.conversationDelete(dp, conv, WRITER));
  fake.advance(4 * 3600_000);
  const viewer = fake.account("viewer");
  fake.addMember(dp, viewer.userId, "viewer");
  const v = mk(viewer.transport);
  assert.ok(has(val(await v.r.contextSearch(dp, ASK))), "teammate reads it");
  assert.ok(!val(await v.r.conversationList(dp)).conversations.some((c) => c.id === conv));
  assert.equal(code(await v.w.memoryAdd(dp, "x", "hello there")), "read_only_access");
});

test("trap 4: a failed store is silent in context_search but an error in memory_search and knowledgebase_search", async () => {
  const { fake, r, w } = world();
  const dp = await newDatapack(w, "trap4", true);
  await saveFact(w, dp);
  fake.advance(12_000);
  assert.ok(has(val(await r.contextSearch(dp, ASK))));
  fake.faults.silentStoreFailure.add("memory");
  fake.faults.silentStoreFailure.add("knowledge_base");
  const cs = await r.contextSearch(dp, ASK);
  assert.equal(cs.ok, true, "no error");
  assert.ok(!has(val(cs)), "just empty");
  assert.equal(code(await r.memorySearch(dp, ASK)), "memory_store_unavailable");
  assert.equal(code(await r.knowledgebaseSearch(dp, ASK)), "knowledge_base_unavailable");
});

test("trap 5: a search that passes the conversation's own id does not return it", async () => {
  const { r, w } = world();
  const dp = await newDatapack(w, "trap5", false);
  const { conv } = await saveFact(w, dp);
  assert.ok(!has(val(await r.contextSearch(dp, ASK, { conversationId: conv, forceSource: "conversation" }))));
  assert.ok(has(val(await r.contextSearch(dp, ASK, { forceSource: "conversation" }))));
});

test("trap 7: every context_search query is kept in the search log", async () => {
  const { fake, r, w } = world();
  const dp = await newDatapack(w, "trap7", true);
  await r.contextSearch(dp, "where is the spare key");
  assert.equal(fake.searchLog(dp).at(-1)?.query, "where is the spare key");
});

test("trap 8: switching search off later does not remove text already indexed", async () => {
  const { r, w } = world();
  const dp = await newDatapack(w, "trap8", false);
  await saveFact(w, dp);
  val(await w.setConversationSearchOptOut(dp, true));
  assert.ok(has(val(await r.contextSearch(dp, ASK))));
});

test("fault: deletes answer success but change nothing", async () => {
  const { fake, r, w } = world();
  const dp = await newDatapack(w, "fault1", true);
  const { conv } = await saveFact(w, dp);
  fake.advance(12_000);
  fake.faults.deletedWithoutDeleting = true;
  const [m] = await allMemories(r, dp);
  val(await w.memoryDelete(dp, m!.id, WRITER));
  val(await w.conversationDelete(dp, conv, WRITER));
  assert.equal((await allMemories(r, dp)).length, 1);
  assert.ok(has(val(await r.conversationGet(dp, conv, WRITER))));
});

test("fault: delayed deletes", async () => {
  const { fake, r, w } = world();
  const dp = await newDatapack(w, "fault2", true);
  await saveFact(w, dp);
  fake.advance(12_000);
  fake.faults.deleteDelayMs = 30_000;
  const [m] = await allMemories(r, dp);
  val(await w.memoryDelete(dp, m!.id, WRITER));
  assert.equal((await allMemories(r, dp)).length, 1, "not yet");
  fake.advance(31_000);
  assert.equal((await allMemories(r, dp)).length, 0);
});

test("fault: totals change during paging", async () => {
  const { fake, r, w } = world();
  const dp = await newDatapack(w, "fault3", true);
  for (let i = 0; i < 3; i++) val(await w.memoryAdd(dp, WRITER, `memory number ${i} about the garden`));
  fake.faults.totalsChangeDuringPaging = true;
  const p1 = val(await r.memoryPage(dp, 1, 2));
  const p2 = val(await r.memoryPage(dp, 2, 2));
  assert.equal(p1.total, 3);
  assert.equal(p2.total, 4);
});

test("fault: a save answers accepted but is never written", async () => {
  const { fake, r, w } = world();
  const dp = await newDatapack(w, "fault4", true);
  const { conv } = await saveFact(w, dp);
  fake.faults.dropNextWrites = 1;
  assert.equal(val(await w.addMessage(dp, conv, WRITER, "fact-1", "(message removed)", "(message removed)")).status, "accepted");
  assert.ok(has(val(await r.conversationGet(dp, conv, WRITER))), "read-back shows the original");
});

test("faults: memory_is_promoted, agent_id_mismatch, read_only_access, quota, rate limit", async () => {
  const { fake, r, w, mk } = world();
  const dp = await newDatapack(w, "fault5", true);
  const [m] = val(await w.memoryAdd(dp, WRITER, "The spare key is under the blue pot by the door"));
  assert.equal(code(await w.memoryDelete(dp, m!.id, "someone_else")), "agent_id_mismatch");
  const viewer = fake.account("v");
  fake.addMember(dp, viewer.userId, "viewer");
  assert.equal(code(await mk(viewer.transport).w.memoryDelete(dp, m!.id, WRITER)), "read_only_access");
  fake.faults.quota.searches = 0;
  assert.equal(code(await r.contextSearch(dp, "spare key")), "quota_exceeded");
  fake.faults.rateLimitAfter = fake.calls;
  assert.equal(code(await r.memoryPage(dp, 1)), "rate_limited");
});

test("fault: datapack limit counts deleted datapacks", async () => {
  const fake = new FakeMeko({ datapackLimit: 2 });
  const a = fake.account("a");
  const w = new MekoWriter(a.transport, new WordsGuard(), new UsageMeter());
  const d1 = val(await w.datapackCreate("one", "x")).datapack_id;
  val(await w.datapackCreate("two", "x"));
  await a.transport.callTool("datapack_delete", { datapack_id: d1 });
  assert.equal(code(await w.datapackCreate("three", "x")), "datapack_limit_reached");
});

test("fault: an item comes back after it was deleted", async () => {
  const { fake, r, w } = world();
  const dp = await newDatapack(w, "fault7", true);
  const [m] = val(await w.memoryAdd(dp, WRITER, "The spare key is under the blue pot by the door"));
  fake.bringBack(dp, m!.id, 60_000);
  val(await w.memoryDelete(dp, m!.id, WRITER));
  assert.equal((await allMemories(r, dp)).length, 0);
  fake.advance(61_000);
  assert.equal((await allMemories(r, dp)).length, 1);
});

test("the default datapack cannot be deleted", async () => {
  const fake = new FakeMeko();
  const a = fake.account("a");
  const del = (id: string) => a.transport.callTool("datapack_delete", { datapack_id: id }) as Promise<{ error?: string }>;
  assert.equal((await del(a.defaultDatapack)).error, "DEFAULT_DATAPACK");
});

test("finding 15 (B8): with search off, a deleted conversation is still listed and readable at 30 min, gone from both at 60", async () => {
  const { world: w, datapack: mk, plant: put, val: ok, has: hit } = await import("./helpers.ts");
  const { r, w: wr, fake } = w();
  const dp = await mk(wr, "b8", true);
  const f = await put(wr, dp, "b8");
  ok(await wr.conversationDelete(dp, f.conv, WRITER));
  fake.advance(30 * 60_000);
  assert.ok(ok(await r.conversationList(dp)).conversations.some((c) => c.id === f.conv));
  assert.ok(hit(ok(await r.conversationGet(dp, f.conv, WRITER))));
  fake.advance(30 * 60_000);
  assert.ok(!ok(await r.conversationList(dp)).conversations.some((c) => c.id === f.conv));
  const got = await r.conversationGet(dp, f.conv, WRITER);
  assert.equal(got.ok ? "ok" : got.error.code, "not_found");
});
