import { test } from "node:test";
import assert from "node:assert/strict";
import { WordsGuard, GuardBlocked } from "../src/guard.ts";
import { MekoReader, MekoWriter, ToolNotAllowed, asError, READ_TOOLS } from "../src/meko/client.ts";
import { UsageMeter, BudgetExceeded } from "../src/meko/usage.ts";
import type { MekoTransport } from "../src/meko/types.ts";

const WORDS = "QW7-RT4M";

function spyTransport(reply: unknown = { ok: 1 }, restReply = { status: 200, body: { data: { deleted: true } } }) {
  const sent: { kind: string; name: string; args: unknown }[] = [];
  const t: MekoTransport = {
    callTool: async (name, args) => { sent.push({ kind: "tool", name, args }); if (reply instanceof Error) throw reply; return reply; },
    rest: async (method, path) => { sent.push({ kind: "rest", name: `${method} ${path}`, args: null }); return restReply; },
  };
  return { t, sent };
}

function setup(reply?: unknown) {
  const { t, sent } = spyTransport(reply);
  const guard = new WordsGuard();
  guard.arm(WORDS);
  const meter = new UsageMeter({ searches: 3, turns: 2 });
  return { t, sent, guard, meter, reader: new MekoReader(t, guard, meter), writer: new MekoWriter(t, guard, meter) };
}

test("guard blocks a search that contains the words, in any form, before anything is sent", async () => {
  const { reader, sent } = setup();
  for (const q of ["what is QW7-RT4M", "qw7 rt4m?", "ＱＷ７－ＲＴ４Ｍ", "Q\u200BW7RT4M", "QW7%2DRT4M", "\\u0051W7-RT4M"]) {
    await assert.rejects(() => reader.contextSearch("dp", q), GuardBlocked, q);
  }
  assert.equal(sent.length, 0);
});

test("guard error never contains the words", async () => {
  const { reader } = setup();
  try {
    await reader.memorySearch("dp", "QW7-RT4M");
    assert.fail("should block");
  } catch (e) {
    assert.ok(e instanceof GuardBlocked);
    assert.equal(new RegExp("qw7|rt4m", "i").test(String(e.message) + String(e.stack)), false);
  }
});

test("guard covers every outgoing path: all read tools, all write tools, REST", async () => {
  const { reader, writer, sent } = setup();
  const w = WORDS;
  const calls: [string, () => Promise<unknown>][] = [
    ["context_search", () => reader.contextSearch("dp", w)],
    ["memory_search", () => reader.memorySearch("dp", w)],
    ["knowledgebase_search", () => reader.knowledgebaseSearch("dp", w)],
    ["conversation_get", () => reader.conversationGet("dp", w, "a")],
    ["memory_get_by_id", () => reader.memoryGetById("dp", w, "a")],
    ["datapack_describe", () => reader.datapackDescribe(w)],
    ["conversation_list", () => reader.conversationList(w)],
    ["memory_get_all", () => reader.memoryPage(w, 1)],
    ["datapack_create", () => writer.datapackCreate(w, "x")],
    ["conversation_create", () => writer.conversationCreate("dp", "a", w)],
    ["conversation_add_message", () => writer.addMessage("dp", "c", "a", "seed", "x", w)],
    ["memory_add", () => writer.memoryAdd("dp", "a", w)],
    ["memory_add metadata", () => writer.memoryAdd("dp", "a", "ok", { note: w })],
    ["memory_update", () => writer.memoryUpdate("dp", "m", "a", w)],
    ["memory_delete_by_id", () => writer.memoryDelete("dp", w, "a")],
    ["conversation_delete", () => writer.conversationDelete("dp", w, "a")],
    ["memory_promote", () => writer.memoryPromote("dp", [w], "a")],
    ["REST promoted delete", () => writer.promotedDelete("dp", w)],
  ];
  for (const [label, fn] of calls) await assert.rejects(fn, GuardBlocked, label);
  assert.equal(sent.length, 0);
});

test("guard still blocks when the transport would fail (error path)", async () => {
  const { reader, sent } = setup(new Error("fetch failed"));
  await assert.rejects(() => reader.contextSearch("dp", "QW7 RT4M"), GuardBlocked);
  assert.equal(sent.length, 0);
  const r = await reader.contextSearch("dp", "a harmless question");
  assert.equal(r.ok, false);
  assert.equal(!r.ok && r.error.code, "network");
});

test("guard lets other calls through and can be disarmed", async () => {
  const { reader, guard, sent } = setup();
  const r = await reader.contextSearch("dp", "What is the back gate code?");
  assert.equal(r.ok, true);
  guard.disarm();
  await reader.contextSearch("dp", "QW7-RT4M");
  assert.equal(sent.length, 2);
});

test("a reader has no write or delete methods, and its core refuses them at runtime", async () => {
  const { reader } = setup();
  const r = reader as unknown as Record<string, unknown>;
  for (const m of ["memoryDelete", "conversationDelete", "promotedDelete", "addMessage", "memoryAdd", "memoryUpdate", "datapackCreate", "memoryPromote"]) {
    assert.equal(r[m], undefined, m);
  }
  // Even borrowing the writer's method cannot reach a write tool through a reader.
  await assert.rejects(() => MekoWriter.prototype.memoryDelete.call(reader, "dp", "m", "a"), ToolNotAllowed);
  await assert.rejects(() => MekoWriter.prototype.promotedDelete.call(reader, "dp", "m"), ToolNotAllowed);
  assert.equal(READ_TOOLS.has("memory_delete_by_id"), false);
});

test("no client can call datapack_delete", async () => {
  const { writer } = setup();
  assert.equal((writer as unknown as Record<string, unknown>)["datapackDelete"], undefined);
});

test("Meko error replies become errors, not data", () => {
  assert.deepEqual(asError({ error: "agent_id_mismatch", detail: "x" }), { code: "agent_id_mismatch", detail: "x", status: undefined });
  assert.deepEqual(asError({ data: null, error: { code: "UNAUTHORIZED", message: "invalid or expired token" } }, 401), { code: "UNAUTHORIZED", detail: "invalid or expired token", status: 401 });
  assert.equal(asError({ __isError: true, body: "boom" })?.code, "tool_error");
  assert.equal(asError({ results: [] }), null);
  assert.equal(asError("text", 500)?.code, "http_500");
});

test("spending limit stops the call before it is sent, and counts by tool", async () => {
  const { reader, writer, sent, meter } = setup();
  for (let i = 0; i < 3; i++) await reader.contextSearch("dp", "q");
  await assert.rejects(() => reader.knowledgebaseSearch("dp", "q"), BudgetExceeded);
  await writer.addMessage("dp", "c", "a", "s", "i", "o");
  await writer.addMessage("dp", "c", "a", "s", "i", "o");
  await assert.rejects(() => writer.addMessage("dp", "c", "a", "s", "i", "o"), BudgetExceeded);
  assert.equal(sent.length, 5);
  assert.equal(meter.counts["context_search"], 3);
  assert.equal(meter.searches, 3);
  assert.equal(meter.turns, 2);
});

test("every search gets a fresh session id unless one is given", async () => {
  const { reader, sent } = setup();
  await reader.contextSearch("dp", "a");
  await reader.contextSearch("dp", "b");
  const ids = sent.map((s) => (s.args as Record<string, string>)["conversation_id"]);
  assert.match(ids[0]!, /^[0-9a-f]{32}$/);
  assert.notEqual(ids[0], ids[1]);
});
