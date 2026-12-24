// Is a datapack empty? Used before Unsay saves anything in a datapack it did not create
// (one the user made by hand in the Meko portal, because datapack_create failed: finding 19):
// unsay-log (log.ts, adoptLog) and the new datapack of a move (move.ts, prepareMove).
// Read-only: lists and describes, never searches or writes.
import type { MekoReader } from "./meko/client.ts";

export type Note = (step: string, ok: boolean, detail?: Record<string, unknown>) => void;

/** Listing does not filter by agent (the Finder lists everything with its own id). */
const AGENTS_FOR_LISTING = "unsay_finder";

/**
 * Returns null if the datapack holds no conversations, no memories (shared ones included) and no
 * files, else the reason it is not empty (or could not be read). Each step is passed to `note`.
 */
export async function notEmptyReason(r: MekoReader, id: string, note: Note): Promise<string | null> {
  const convs = await r.conversationList(id, { limit: 200, agentId: AGENTS_FOR_LISTING });
  if (!convs.ok) { note("conversation_list", false, { error: convs.error.code }); return "its conversations could not be listed"; }
  const nConv = convs.value.conversations.length + (convs.value.has_more ? 1 : 0);
  note("conversation_list", nConv === 0, { conversations: convs.value.conversations.length, has_more: convs.value.has_more });
  if (nConv > 0) return "it already holds conversations";
  for (const promoted of [false, true]) {
    const mem = await r.memoryPage(id, 1, 100, { promoted, agentId: AGENTS_FOR_LISTING });
    if (!mem.ok) { note(promoted ? "promoted memories" : "memory_get_all", false, { error: mem.error.code }); return "its memories could not be listed"; }
    const n = Math.max(mem.value.total ?? 0, mem.value.rows.length);
    note(promoted ? "promoted memories" : "memory_get_all", n === 0, { memories: n });
    if (n > 0) return promoted ? "it already holds shared memories" : "it already holds memories";
  }
  const d0 = await r.datapackDescribe(id);
  if (!d0.ok) { note("datapack_describe", false, { error: d0.error.code }); return "it could not be described"; }
  const files = Number((d0.value as Record<string, unknown>)["knowledge_base_file_count"] ?? 0);
  const memCount = Number(d0.value.memory_count ?? 0);
  // Safe fields only: describe also returns a database connection string, which is never kept.
  note("datapack_describe", files === 0 && memCount === 0, { memory_count: memCount, knowledge_base_file_count: files, conversation_search_opt_out: d0.value.conversation_search_opt_out ?? null });
  if (files > 0 || memCount > 0) return "it already holds memories or files";
  return null;
}
