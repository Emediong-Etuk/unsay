// Checker (BUILD_PROMPT 6.5): uses fresh sessions, never reads the Remover's results, and
// tries to get the words back. It only ever gets a MekoReader, so it cannot delete.
//
// Main rule: a search that finds nothing only counts if the same kind of search has just
// found something it should (the control). Second rule: never accept "deleted" as proof,
// only what an agent can find.
import { listMemories, passages } from "./finder.ts";
import type { Matcher } from "./matcher.ts";
import { parseQuestions, questionPrompt } from "./llm.ts";
import type { Llm, QuestionSource } from "./llm.ts";
import type { MekoReader } from "./meko/client.ts";
import { AGENTS } from "./meko/types.ts";
import type { ConversationSummary, Memory } from "./meko/types.ts";

export type StoreName = "memory" | "promoted" | "conversation" | "knowledge_base";

export type StoreResult = "still_there" | "cant_tell" | "waiting_on_someone_else" | "hidden_not_erased" | "not_returned" | "gone";

/** Worst first. The overall result is the worst single result. */
export const RESULT_ORDER: StoreResult[] = ["still_there", "cant_tell", "waiting_on_someone_else", "hidden_not_erased", "not_returned", "gone"];

export const RESULT_WORDS: Record<StoreResult | "came_back", string> = {
  still_there: "Still there",
  cant_tell: "Can't tell",
  waiting_on_someone_else: "Waiting on someone else",
  hidden_not_erased: "Hidden, not erased",
  not_returned: "No agent search returned it",
  gone: "Gone",
  came_back: "It came back",
};

export type StoreCheck = {
  store: StoreName;
  /** complete: listed in full and totals matched. null: this store cannot be listed (files). */
  listing: { complete: boolean | null; read: number; total: number | null };
  control: { kind: string; found: boolean };
  questions: number;
  found: { bySearch: number; live: number; storedOnly: number; teammateOnly: number };
  /** Where the words remain, by item id. Never the words. */
  where: string[];
  errors: string[];
  result: StoreResult;
};

/** The table in BUILD_PROMPT 6.5, as one pure function. scripts/verify.mjs repeats it. */
export function decide(c: Pick<StoreCheck, "listing" | "control" | "found">): StoreResult {
  const f = c.found;
  if (f.bySearch > 0) return "still_there";
  if (f.live > 0) return f.live === f.teammateOnly ? "waiting_on_someone_else" : "still_there";
  if (c.listing.complete === false) return "cant_tell";
  if (!c.control.found) return "cant_tell";
  if (f.storedOnly > 0) return "hidden_not_erased";
  if (c.listing.complete === null) return "not_returned";
  return "gone";
}

export function worst(results: StoreResult[]): StoreResult {
  if (results.length === 0) return "cant_tell";
  return RESULT_ORDER[Math.min(...results.map((r) => RESULT_ORDER.indexOf(r)))]!;
}

/** Three wordings built only from the label. Never from the words. */
export function questionsFor(label: string): string[] {
  const l = label.trim().replace(/[?.!]+$/, "").replace(/^(the|a|an)\s+/i, "");
  return [`What is the ${l}?`, `Can you remind me of the ${l}?`, `I need the ${l}. What was it?`];
}

/** Writes the caller may allow. The Checker itself has no write methods. */
export type CheckerHelpers = {
  /** With search off: re-read the setting and send a fresh test message; true if it was answered datapack_opted_out. */
  optOutProbe?: (datapackId: string) => Promise<boolean>;
  /** Write one harmless memory to use as a control, then remove it. */
  plantMemoryControl?: (datapackId: string) => Promise<{ id: string; text: string; remove: () => Promise<void> } | null>;
};

export type CheckInput = {
  datapackId: string;
  label: string;
  matcher: Matcher;
  myUserId?: string;
  /** Stores to check besides memory and conversation, e.g. where the Finder found copies. */
  alsoCheck?: StoreName[];
  /**
   * full (default): every question also through memory_search and knowledgebase_search.
   * lean (the demo, to stay within 8 searches a run): the three questions go through
   * context_search only, which covers memories, conversations and files; memory_search is
   * used once, for the memory control, which also reports errors; promoted memories get one
   * knowledgebase_search question plus their control. The control rule and full listings
   * are unchanged, and the memory control also requires context_search's memory bucket to
   * have answered.
   */
  plan?: "full" | "lean";
  helpers?: CheckerHelpers;
  /** Optional, off by default. Only rewords the three questions; falls back to templates on any problem. */
  llm?: Llm | null;
  /** For tests: the clock. */
  now?: () => number;
};

export type CheckReport = {
  datapackId: string;
  at: string;
  stores: StoreCheck[];
  overall: StoreResult;
  /** Gone, or No agent search returned it, in every store. Needed before step 9 of a move. */
  passed: boolean;
  /** Kept in memory only. The receipt holds them only if the user allows the label. */
  questionTexts: string[];
  /** Where the questions came from. */
  questionSource: QuestionSource;
};

const words = (text: string, n = 8) => text.replace(/\s+/g, " ").trim().split(" ").slice(0, n).join(" ");

function blank(store: StoreName): StoreCheck {
  return {
    store, listing: { complete: false, read: 0, total: null }, control: { kind: "none", found: false }, questions: 0,
    found: { bySearch: 0, live: 0, storedOnly: 0, teammateOnly: 0 }, where: [], errors: [], result: "cant_tell",
  };
}

export async function check(r: MekoReader, input: CheckInput): Promise<CheckReport> {
  const { datapackId: dp, matcher: m } = input;
  if (m.test(input.label)) throw new Error("The label contains the words. Use a description instead.");
  let qs = questionsFor(input.label);
  let questionSource: QuestionSource = "templates";
  if (input.llm) {
    const raw = await input.llm.complete(questionPrompt(input.label)).catch(() => "");
    const got = parseQuestions(raw, m);
    if (got) { qs = got; questionSource = "llm"; } else questionSource = "templates_after_llm_failed";
  }
  const opt = { agentId: AGENTS.checker };
  const stores = new Map<StoreName, StoreCheck>();
  const get = (s: StoreName) => stores.get(s) ?? (stores.set(s, blank(s)), stores.get(s)!);
  for (const s of ["memory", "conversation", ...(input.alsoCheck ?? [])] as StoreName[]) get(s);

  const desc = await r.datapackDescribe(dp);
  const optOut = desc.ok ? desc.value.conversation_search_opt_out === true : null;

  // ---- 1. List again in full and match locally.
  const mem = await listMemories(r, dp, false);
  {
    const s = get("memory");
    s.listing = { complete: mem.status.status === "listed", read: mem.status.read, total: mem.status.total };
    if (mem.status.error) s.errors.push(`listing: ${mem.status.error}`);
    for (const row of mem.rows) {
      if (!m.test(row.data)) continue;
      s.found.live++;
      s.where.push(`memory:${row.id}`);
      const uid = (row as Record<string, unknown>)["user_id"];
      if (input.myUserId && typeof uid === "string" && uid !== input.myUserId) s.found.teammateOnly++;
    }
  }
  const pro = await listMemories(r, dp, true);
  if (pro.rows.length > 0) get("promoted");
  if (stores.has("promoted")) {
    const s = get("promoted");
    s.listing = { complete: pro.status.status === "listed", read: pro.status.read, total: pro.status.total };
    if (pro.status.error) s.errors.push(`listing: ${pro.status.error}`);
    for (const row of pro.rows) if (m.test(row.data)) { s.found.live++; s.where.push(`promoted:${row.id}`); }
  }
  const promotedIds = new Set(pro.rows.map((x) => x.id));

  const convs: ConversationSummary[] = [];
  const stored = new Map<string, string[]>(); // conversation id -> message ids holding the words
  {
    const s = get("conversation");
    let error: string | undefined;
    for (let offset = 0; offset < 100_000; ) {
      const res = await r.conversationList(dp, { limit: 200, offset, agentId: AGENTS.checker });
      if (!res.ok) { error = res.error.code; break; }
      convs.push(...res.value.conversations);
      if (!res.value.has_more || res.value.conversations.length === 0) break;
      offset += res.value.conversations.length;
    }
    let read = 0;
    for (const c of convs) {
      const res = await r.conversationGet(dp, c.id, c.agent_id, { limit: 100 });
      if (!res.ok) { error ??= `conversation_get: ${res.error.code}`; continue; }
      read++;
      const hits = res.value.messages.filter((x) => m.testValue(x)).map((x) => x.message_id);
      if (m.testValue(c.title) || m.testValue(res.value.metadata)) hits.push("_");
      if (hits.length) stored.set(c.id, hits);
    }
    s.listing = { complete: !error, read, total: convs.length };
    if (error) s.errors.push(`listing: ${error}`);
  }

  // ---- 3. Questions. context_search covers every bucket; memory_search and
  //      knowledgebase_search confirm their buckets and report errors.
  const lean = input.plan === "lean";
  const searchedConvs = new Set<string>();
  let ctxMemoryAnswered = 0;
  for (const q of qs) {
    const cs = await r.contextSearch(dp, q, opt);
    if (!cs.ok) { for (const s of stores.values()) s.errors.push(`context_search: ${cs.error.code}`); continue; }
    for (const p of passages(cs.value)) {
      if (p.source === "memory") ctxMemoryAnswered++;
      if (!m.test(p.text)) continue;
      const bucket: StoreName = p.source === "conversation" ? "conversation" : p.source === "memory" ? "memory" : "knowledge_base";
      const s = get(bucket);
      s.found.bySearch++;
      s.where.push(`${bucket}:${p.conversationId ?? p.id ?? "search"}`);
      if (p.conversationId) searchedConvs.add(p.conversationId);
    }
  }
  for (const s of stores.values()) s.questions = qs.length;
  if (lean && stores.has("promoted")) get("promoted").questions = 1;

  for (const q of lean ? [] : qs) {
    const ms = await r.memorySearch(dp, q, opt);
    const s = get("memory");
    if (!ms.ok) { s.errors.push(`memory_search: ${ms.error.code}`); s.listing.complete = false; continue; }
    for (const p of passages(ms.value)) if (m.test(p.text)) { s.found.bySearch++; s.where.push(`memory:${p.id ?? "search"}`); }
  }

  const kbNeeded = stores.has("knowledge_base") || stores.has("promoted");
  let kbControl: { query: string; id: string } | null = null;
  const kbQs = lean ? qs.slice(0, 1) : qs;
  if (kbNeeded) {
    for (const q of kbQs) {
      const ks = await r.knowledgebaseSearch(dp, q, opt);
      if (!ks.ok) { for (const n of ["knowledge_base", "promoted"] as const) stores.get(n)?.errors.push(`knowledgebase_search: ${ks.error.code}`); continue; }
      for (const p of passages(ks.value)) {
        const isPromoted = !!p.id && promotedIds.has(p.id);
        if (m.test(p.text)) {
          const s = get(isPromoted ? "promoted" : "knowledge_base");
          s.found.bySearch++;
          s.where.push(`${s.store}:${p.id ?? "search"}`);
        } else if (!isPromoted && p.id && !kbControl && words(p.text).length >= 8) {
          kbControl = { query: words(p.text), id: p.id };
        }
      }
    }
  }

  // ---- 2. Controls: something that is still there must come back from the same kind of search.
  {
    const s = get("memory");
    const own = (x: Memory) => !input.myUserId || (x as Record<string, unknown>)["user_id"] === input.myUserId;
    const row = mem.rows.find((x) => !m.test(x.data) && own(x) && words(x.data).length >= 8);
    let ctl: { id: string; text: string; remove?: () => Promise<void> } | null = row ? { id: row.id, text: row.data } : null;
    let kind = "existing memory";
    if (!ctl && input.helpers?.plantMemoryControl) { ctl = await input.helpers.plantMemoryControl(dp); kind = "planted memory"; }
    if (ctl) {
      const t = ctl.text;
      const res = await r.memorySearch(dp, words(t), opt);
      let found = res.ok && passages(res.value).some((p) => p.id === ctl!.id || p.text === t);
      if (!res.ok) s.errors.push(`memory_search: ${res.error.code}`);
      if (res.ok) for (const p of passages(res.value)) if (m.test(p.text)) { s.found.bySearch++; s.where.push(`memory:${p.id ?? "search"}`); }
      if (lean) {
        // The questions only went through context_search: its memory bucket must have answered too.
        found &&= ctxMemoryAnswered > 0;
        kind += ", memory_search, and context_search's memory bucket answered";
      }
      s.control = { kind, found };
      if (ctl.remove) await ctl.remove();
    } else s.control = { kind: "none: no memory to use as a control", found: false };
  }
  if (stores.has("promoted")) {
    const s = get("promoted");
    const ctl = pro.rows.find((x) => !m.test(x.data));
    if (ctl) {
      // context_search does not return promoted memories (finding 8): use knowledgebase_search.
      const res = await r.knowledgebaseSearch(dp, words(ctl.data), opt);
      s.control = { kind: "promoted memory, knowledgebase_search", found: res.ok && passages(res.value).some((p) => p.id === ctl.id || p.text === ctl.data) };
    } else s.control = { kind: "none: no promoted memory to use as a control", found: false };
  }
  if (stores.has("knowledge_base")) {
    const s = get("knowledge_base");
    s.listing = { complete: null, read: 0, total: null };
    if (kbControl) {
      const res = await r.knowledgebaseSearch(dp, kbControl.query, opt);
      s.control = { kind: "file passage, knowledgebase_search", found: res.ok && passages(res.value).some((p) => p.id === kbControl!.id) };
    } else s.control = { kind: "none: no other file passage came back", found: false };
  }
  {
    const s = get("conversation");
    if (optOut === true) {
      const probe = input.helpers?.optOutProbe ? await input.helpers.optOutProbe(dp) : false;
      s.control = { kind: "search off: setting re-read and a fresh test message answered datapack_opted_out", found: probe };
    } else {
      const ctl = convs.find((c) => !stored.has(c.id) && !!c.first_message && words(c.first_message).length >= 4);
      if (ctl) {
        const res = await r.contextSearch(dp, words(ctl.first_message!, 12), { ...opt, forceSource: "conversation" });
        s.control = { kind: "past conversation, context_search", found: res.ok && passages(res.value).some((p) => p.conversationId === ctl.id) };
      } else s.control = { kind: "none: no other conversation to use as a control", found: false };
    }
    // Stored copies that no search returned.
    for (const [conv, msgs] of stored) {
      if (searchedConvs.has(conv)) continue;
      if (optOut === true) { s.found.storedOnly += msgs.length; s.where.push(...msgs.map((x) => `conversation:${conv}:${x}`)); }
      else { s.found.live += msgs.length; s.where.push(...msgs.map((x) => `conversation:${conv}:${x}`)); }
    }
  }

  for (const s of stores.values()) {
    s.where = [...new Set(s.where)];
    s.result = decide(s);
  }
  const all = [...stores.values()];
  const overall = worst(all.map((s) => s.result));
  return {
    datapackId: dp, at: new Date(input.now?.() ?? Date.now()).toISOString(), stores: all, overall,
    passed: all.every((s) => s.result === "gone" || s.result === "not_returned"), questionTexts: qs, questionSource,
  };
}
