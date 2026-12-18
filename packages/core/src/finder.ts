// Finder (BUILD_PROMPT 6.3): lists every copy of the words. It never deletes: it only
// ever gets a MekoReader. It lists rather than searches wherever Meko allows it, and
// compares the rows it read with the totals Meko reports.
import { Matcher, MAX_COPIES } from "./matcher.ts";
import type { MekoReader } from "./meko/client.ts";
import { AGENTS } from "./meko/types.ts";
import type { Conversation, ConversationSummary, Memory, Result } from "./meko/types.ts";

export type CopyStore = "memory" | "promoted" | "conversation" | "knowledge_base" | "search_only";

export type Copy = {
  /** Stable key, e.g. "memory:<id>" or "conversation:<conversation>:<message>". Never contains the words. */
  key: string;
  store: CopyStore;
  id: string;
  conversationId?: string;
  messageId?: string;
  /** The agent that wrote it: needed to delete or overwrite it. */
  agentId?: string | null;
  /** Whose it is: only the writer can delete a private memory. */
  author: "me" | "teammate" | "unknown";
  date?: string;
  /** A preview with the words hidden. */
  preview: string;
  /** Which part of the item holds the words. */
  fields: string[];
  /** Can agents find it with context_search? */
  searchable: boolean;
};

export type StoreStatus = {
  store: "memory" | "promoted" | "conversation" | "knowledge_base" | "search";
  /** listed: read in full and totals matched. searched: only searched, not fully listed. cant_tell: incomplete. */
  status: "listed" | "searched" | "skipped" | "cant_tell";
  read: number;
  total: number | null;
  error?: string;
};

export type Inventory = {
  datapackId: string;
  at: string;
  copies: Copy[];
  stores: StoreStatus[];
  optOut: boolean | null;
  /** Conversations that context_search returned for the label (any text). */
  searchHitConversations: string[];
  conversations: ConversationSummary[];
  tooMany: boolean;
};

export type FinderInput = {
  datapackId: string;
  /** "What is it about?": used for searching. */
  label: string;
  /** The exact words: matched locally, never sent. */
  matcher: Matcher;
  /** The caller's own Meko user id, to tell own memories from a teammate's. */
  myUserId?: string;
  /** false: list only, no searches (the demo, where the Checker's searches cover the same places). */
  searches?: boolean;
};

const PREVIEW = 160;

function preview(m: Matcher, text: string): string {
  const masked = m.mask(text);
  const at = masked.indexOf("•••");
  const start = Math.max(0, at - PREVIEW / 2);
  const cut = masked.slice(start, start + PREVIEW);
  return (start > 0 ? "…" : "") + cut + (start + PREVIEW < masked.length ? "…" : "");
}

export async function listMemories(r: MekoReader, datapackId: string, promoted: boolean): Promise<{ rows: Memory[]; status: StoreStatus }> {
  const store = promoted ? "promoted" : "memory";
  for (let attempt = 1; attempt <= 2; attempt++) {
    const rows: Memory[] = [];
    let total: number | null = null;
    let error: string | undefined;
    for (let page = 1; page <= 1000; page++) {
      const res = await r.memoryPage(datapackId, page, 100, { promoted, agentId: AGENTS.finder });
      if (!res.ok) { error = res.error.code; break; }
      rows.push(...res.value.rows);
      if (total !== null && res.value.total !== total) { error = "total_changed_while_paging"; }
      total = res.value.total;
      if (page >= res.value.total_pages || res.value.rows.length === 0) break;
    }
    if (!error && total !== null && rows.length === total) return { rows, status: { store, status: "listed", read: rows.length, total } };
    if (attempt === 2 || (error && error !== "total_changed_while_paging")) {
      return { rows, status: { store, status: "cant_tell", read: rows.length, total, error: error ?? "rows_read_differ_from_total" } };
    }
  }
  throw new Error("unreachable");
}

async function listConversations(r: MekoReader, datapackId: string) {
  const all: ConversationSummary[] = [];
  let error: string | undefined;
  for (let offset = 0; offset < 100_000; ) {
    const res = await r.conversationList(datapackId, { limit: 200, offset, agentId: AGENTS.finder });
    if (!res.ok) { error = res.error.code; break; }
    all.push(...res.value.conversations);
    if (!res.value.has_more || res.value.conversations.length === 0) break;
    offset += res.value.conversations.length;
  }
  return { all, error };
}

async function readConversation(r: MekoReader, datapackId: string, c: ConversationSummary): Promise<Result<Conversation>> {
  const messages: Conversation["messages"] = [];
  let first: Conversation | null = null;
  for (let offset = 0; offset < 100_000; offset += 100) {
    // Needs the writer's agent_id (finding 1).
    const res = await r.conversationGet(datapackId, c.id, c.agent_id, { limit: 100, offset });
    if (!res.ok) return res;
    first ??= res.value;
    messages.push(...(res.value.messages ?? []));
    const total = res.value.message_count ?? messages.length;
    if (messages.length >= total || (res.value.messages ?? []).length === 0) break;
  }
  return { ok: true, value: { ...first!, messages } };
}

/** Extract the passages of a search reply, wherever Meko puts them. */
export function passages(reply: unknown): { source: string; text: string; conversationId?: string; id?: string }[] {
  const out: { source: string; text: string; conversationId?: string; id?: string }[] = [];
  const visit = (v: unknown, bucket: string) => {
    if (Array.isArray(v)) { for (const x of v) visit(x, bucket); return; }
    if (!v || typeof v !== "object") return;
    const o = v as Record<string, unknown>;
    // Live knowledgebase_search (18 Dec 2026): { id: <chunk>, chunk_text, document_id,
    // metadata_filters: { source: "memory", agent_id, memory_id } } for a promoted memory.
    const text = ["text", "content", "memory", "data", "input", "output", "chunk", "chunk_text"].map((k) => o[k]).filter((x) => typeof x === "string").join("\n");
    if (text) {
      const meta = o["metadata_filters"] && typeof o["metadata_filters"] === "object" ? (o["metadata_filters"] as Record<string, unknown>) : {};
      const str = (x: unknown) => (typeof x === "string" ? x : undefined);
      out.push({
        source: str(o["source"]) ?? bucket,
        text,
        conversationId: str(o["conversation_id"]),
        // A promoted memory is known by its memory id; a file by its document id (what deletes it).
        id: str(meta["memory_id"]) ?? str(o["document_id"]) ?? str(o["id"]),
      });
      return;
    }
    for (const [k, x] of Object.entries(o)) visit(x, k);
  };
  visit(reply, "results");
  return out;
}

export async function find(r: MekoReader, input: FinderInput): Promise<Inventory> {
  const { datapackId, matcher: m, label } = input;
  const copies: Copy[] = [];
  const stores: StoreStatus[] = [];
  const author = (userId: unknown): Copy["author"] => (!input.myUserId || typeof userId !== "string" ? "unknown" : userId === input.myUserId ? "me" : "teammate");

  const desc = await r.datapackDescribe(datapackId);
  const optOut = desc.ok ? desc.value.conversation_search_opt_out === true : null;

  // 1. Private memories, listed.
  const mem = await listMemories(r, datapackId, false);
  stores.push(mem.status);
  for (const row of mem.rows) {
    if (!m.test(row.data)) continue;
    copies.push({
      key: `memory:${row.id}`, store: "memory", id: row.id, agentId: row.agent_id ?? null,
      author: author((row as Record<string, unknown>)["user_id"]), date: row.created_at, preview: preview(m, row.data),
      fields: ["memory"], searchable: true, conversationId: row.conversation_id ?? undefined,
    });
  }

  // 1b. Promoted (collective) memories, listed.
  const pro = await listMemories(r, datapackId, true);
  stores.push(pro.status);
  for (const row of pro.rows) {
    if (!m.test(row.data)) continue;
    copies.push({
      key: `promoted:${row.id}`, store: "promoted", id: row.id, agentId: row.agent_id ?? null, author: "unknown",
      date: (row as Record<string, unknown>)["promoted_to_kb_at"] as string | undefined, preview: preview(m, row.data),
      fields: ["memory"], searchable: true,
    });
  }

  // 1c. Conversations with all their messages, listed.
  const convs = await listConversations(r, datapackId);
  let convRead = 0;
  let convError = convs.error;
  const listedIds = new Set(convs.all.map((c) => c.id));
  for (const c of convs.all) {
    const res = await readConversation(r, datapackId, c);
    if (!res.ok) { convError ??= `conversation_get: ${res.error.code}`; continue; }
    convRead++;
    // The list's first_message is a view of the first message (finding 2), not a separate copy.
    if (m.testValue(c.title) || m.testValue(res.value.metadata)) {
      const fields = [m.testValue(c.title) ? "title" : "", m.testValue(res.value.metadata) ? "metadata" : ""].filter(Boolean);
      copies.push({
        key: `conversation:${c.id}:_`, store: "conversation", id: c.id, conversationId: c.id, agentId: c.agent_id, author: "unknown",
        date: c.started_at, preview: preview(m, `${c.title ?? ""} ${c.first_message ?? ""}`), fields, searchable: false,
      });
    }
    for (const msg of res.value.messages) {
      const parts: [string, unknown][] = [["input", msg.input], ["output", msg.output], ["reasoning", msg.reasoning], ["plan", msg.plan], ["metadata", msg.metadata]];
      const fields = parts.filter(([, v]) => m.testValue(v)).map(([k]) => k);
      if (!fields.length) continue;
      copies.push({
        key: `conversation:${c.id}:${msg.message_id}`, store: "conversation", id: msg.message_id, conversationId: c.id, messageId: msg.message_id,
        agentId: c.agent_id, author: "unknown", date: msg.created_at, preview: preview(m, `${msg.input}\n${msg.output}`), fields,
        // Decided below from the datapack's search setting and what search returns.
        searchable: true,
      });
    }
  }
  stores.push({
    store: "conversation", status: convError ? "cant_tell" : "listed", read: convRead, total: convs.all.length,
    ...(convError ? { error: convError } : {}),
  });

  // 3. Knowledge base files cannot be listed as text: search by label, match locally.
  const kb = input.searches === false ? null : await r.knowledgebaseSearch(datapackId, label, { agentId: AGENTS.finder });
  if (!kb) stores.push({ store: "knowledge_base", status: "skipped", read: 0, total: null });
  else if (!kb.ok) stores.push({ store: "knowledge_base", status: "cant_tell", read: 0, total: null, error: kb.error.code });
  else {
    const ps = passages(kb.value);
    stores.push({ store: "knowledge_base", status: "searched", read: ps.length, total: null });
    for (const p of ps) {
      if (!m.test(p.text)) continue;
      // Promoted memories also come back here (finding 8): they are already listed above.
      if (p.id && copies.some((c) => c.store === "promoted" && c.id === p.id)) continue;
      copies.push({
        key: `knowledge_base:${p.id ?? copies.length}`, store: "knowledge_base", id: p.id ?? "", author: "unknown",
        preview: preview(m, p.text), fields: ["file passage"], searchable: true,
      });
    }
  }

  // 4. context_search with the label, fresh session (trap 5): finds deleted conversations
  //    that are still searchable, and tells which listed conversations are in the index.
  const cs = input.searches === false ? null : await r.contextSearch(datapackId, label, { agentId: AGENTS.finder });
  const hitConvs = new Set<string>();
  if (!cs) stores.push({ store: "search", status: "skipped", read: 0, total: null });
  else if (!cs.ok) stores.push({ store: "search", status: "cant_tell", read: 0, total: null, error: cs.error.code });
  else {
    const ps = passages(cs.value);
    stores.push({ store: "search", status: "searched", read: ps.length, total: null });
    for (const p of ps) {
      if (p.source !== "conversation") continue;
      if (p.conversationId) hitConvs.add(p.conversationId);
      if (!m.test(p.text)) continue;
      const listed = p.conversationId ? listedIds.has(p.conversationId) : false;
      const key = `search_only:${p.conversationId ?? copies.length}`;
      if (!listed && !copies.some((x) => x.key === key)) {
        copies.push({
          key, store: "search_only", id: p.conversationId ?? "", conversationId: p.conversationId,
          author: "unknown", preview: preview(m, p.text), fields: ["search index"], searchable: true,
        });
      }
    }
  }

  // A stored message is searchable unless search was off and search did not return it.
  for (const c of copies) {
    if (c.store !== "conversation") continue;
    c.searchable = optOut === true ? hitConvs.has(c.conversationId ?? "") : true;
  }

  return {
    datapackId, at: new Date().toISOString(), copies, stores, optOut,
    searchHitConversations: [...hitConvs], conversations: convs.all,
    tooMany: copies.length > MAX_COPIES,
  };
}
