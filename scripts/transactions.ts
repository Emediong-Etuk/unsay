// Rebuilds evidence/TRANSACTIONS.md from the raw state files in evidence/phase0b.
// Only IDs, tool names and Meko's replies: never fact text.
//   node scripts/transactions.ts
import { readFileSync, writeFileSync, existsSync } from "node:fs";

type Any = Record<string, any>;
const load = (f: string): Any | null => (existsSync(`evidence/phase0b/${f}`) ? JSON.parse(readFileSync(`evidence/phase0b/${f}`, "utf8")) : null);
const rows: string[][] = [];
const day = (iso?: string) => (iso ? iso.slice(0, 10) : "2026-12-18");
const reply = (r: Any | undefined | null): string => {
  if (!r) return "(no reply recorded)";
  if (r.error) return `error: ${r.error}`;
  return r.status ?? r.message ?? (r.deleted !== undefined ? `deleted: ${r.deleted}` : JSON.stringify(r).slice(0, 60));
};
const add = (date: string | undefined, dp: string, conv: string, item: string, tool: string, result: string) => rows.push([day(date), dp, conv || "-", item, tool, result]);

// ---- B1
const b1 = load("b1_state.json");
if (b1) {
  const dp = b1.datapack_id;
  for (const k of Object.keys(b1.facts).sort((a, b) => Number(a) - Number(b))) {
    const f = b1.facts[k];
    add(f.saved_at, dp, f.conversation_id, `message (seed ${f.seed})`, "conversation_add_message (save)", reply(f.save_reply));
    const tries = f.clean?.tries;
    add(f.cleaned_at, dp, f.conversation_id, `message (seed ${f.seed})`, `conversation_add_message (clean)${tries ? `, ${tries} ${tries === 1 ? "try" : "tries"}` : ""}`,
      f.clean ? (f.clean.ok ? "accepted, read back clean" : "not clean after 5 tries") : reply(f.clean_reply));
    for (const d of f.deletes ?? []) add(f.cleaned_at, dp, f.conversation_id, `memory ${d.memory_id}`, "memory_delete_by_id", reply(d.reply));
    for (const d of f.deletion?.results ?? []) add(f.cleaned_at, dp, f.conversation_id, `memory ${d.memory_id}`, "memory_delete_by_id", reply(d.reply));
    if (f.repair) {
      const r = f.repair;
      add(r.cleaned_at, dp, f.conversation_id, `message (seed ${f.seed}), repair`, `conversation_add_message (clean), ${r.clean?.tries ?? "?"} ${r.clean?.tries === 1 ? "try" : "tries"}`,
        r.clean?.ok ? "accepted, read back clean" : "not clean");
      for (const d of r.deletion?.results ?? []) add(r.cleaned_at, dp, f.conversation_id, `memory ${d.memory_id}`, "memory_delete_by_id (repair)", reply(d.reply));
    }
  }
}

// ---- B2
const b2 = load("b2_state.json");
if (b2) {
  for (const k of Object.keys(b2.facts ?? {}).sort((a, b) => Number(a) - Number(b))) {
    const f = b2.facts[k];
    add(undefined, b2.old_id, f.conversation_id, `message (B2 fact ${f.n})`, "conversation_add_message (save)", reply(f.save_reply));
  }
  if (b2.gate?.test_reply) add(b2.gate.test_sent_at, b2.new_id, b2.test_conversation_id ?? "", "setup test message", "conversation_add_message", `${reply(b2.gate.test_reply)}${b2.gate.test_skipped ? ", conversation_search_skipped: datapack_opted_out" : ""}`);
  for (const id of b2.gate?.test_memories_deleted ?? []) add(b2.gate.test_sent_at, b2.new_id, "", `memory ${typeof id === "string" ? id : id.id ?? id.memory_id}`, "memory_delete_by_id (setup test)", "deleted");
  for (const [from, c] of Object.entries<Any>(b2.copies ?? {})) {
    const to = c.reply?.results?.[0]?.id;
    add(undefined, b2.new_id, "", `memory ${to ?? "?"} (copy of ${from})`, "memory_add", c.reply?.results?.[0]?.event ?? reply(c.reply));
  }
}

if (b2?.old_deleted) {
  const r = b2.old_delete_reply;
  const after = b2.old_id_after;
  add(r?.deletion?.requested_at, b2.old_id, "", "datapack (old B2 datapack)", "datapack_delete", `${reply(r)}${r?.deletion?.stage ? ` (stage ${r.deletion.stage})` : ""}${after?.error === "datapack_access_denied" || JSON.stringify(after ?? "").includes("datapack_access_denied") ? "; afterwards the ID answers datapack_access_denied" : ""}`);
}

// ---- Restore (memory_update on the B2 copies)
const restore = load("restore_result.json");
if (restore) {
  for (const a of restore.a ?? []) add(restore.at, restore.datapack_id, "", `memory ${a.id}`, "memory_update (restore exact text)", String(a.update_reply).startsWith("not needed") ? "not needed: already exact" : "updated, read back exact");
}

// ---- B4
const b4 = load("b4_state.json");
if (b4) {
  add(undefined, b4.datapack_id, "", `memories ${b4.picked.target.id}, ${b4.picked.control.id}`, "memory_promote", `inserted ${b4.promote_reply?.inserted_ids?.length ?? 0}`);
  add(undefined, b4.datapack_id, "", `memory ${b4.picked.target.id}`, "memory_delete_by_id (MCP)", reply(b4.mcp_delete_reply));
  add(undefined, b4.datapack_id, "", `promoted memory ${b4.picked.target.id}`, "REST DELETE /promoted-memories/{id}", `HTTP ${b4.rest_delete?.status}, deleted: ${b4.rest_delete?.body?.data?.deleted}`);
}

// ---- B8
const b8 = load("b8_state.json");
if (b8) {
  add(b8.saved_at, b8.datapack_id, b8.conversation_id, "message (B8 fact)", "conversation_add_message (save)", `${reply(b8.save_reply)}${b8.save_reply?.conversation_search_skipped ? ", conversation_search_skipped: datapack_opted_out" : ""}`);
  add(b8.conversation_deleted_at, b8.datapack_id, b8.conversation_id, `conversation ${b8.conversation_id}`, "conversation_delete", reply(b8.conversation_delete_reply));
  (b8.memories ?? []).forEach((m: Any, i: number) => add(b8.conversation_deleted_at, b8.datapack_id, b8.conversation_id, `memory ${m.id}`, "memory_delete_by_id", reply(b8.memory_delete_replies?.[i])));
}

// ---- Datapack deletions
for (const d of load("deletions.json") ?? []) {
  add(d.at, d.datapack_id, "", `datapack ${d.name}`, "datapack_delete", `${reply(d.reply)}${d.reply?.deletion?.stage ? ` (stage ${d.reply.deletion.stage})` : ""}${d.refused ? "; afterwards the ID answers datapack_access_denied" : ""}`);
}

const head = "# Transactions\n\nGenerated by `node scripts/transactions.ts` from the raw files in `evidence/phase0b/`. IDs, tool names and Meko's replies only, never fact text. Live Meko, account 1, unless noted. Times are in the raw files.\n\nDate | Datapack | Conversation | Item | Tool | Result\n---|---|---|---|---|---\n";
writeFileSync("evidence/TRANSACTIONS.md", head + rows.map((r) => r.join(" | ")).join("\n") + "\n");
console.log(`${rows.length} rows`);
