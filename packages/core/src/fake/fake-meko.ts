// A fake Meko for tests. It behaves the way live Meko Cloud behaved in our tests on
// 18 December 2026 (docs/MEKO_FINDINGS.md, BUILD_PROMPT section 2), and can be told to
// misbehave (BUILD_PROMPT section 9). Time is a manual clock: call advance(ms).
//
// Behaviour reproduced, by finding:
//  T1    deleting a memory leaves the message; search still returns it
//  T4/B6 conversation_delete answers "deleted"; the text stays in search; the listing hides
//        it only after a while (listed at 54 min, gone by ~3 h)
//  R1    overwriting a message with the same seed changes the stored copy, not the index
//  R2    a deleted datapack answers datapack_access_denied at once
//  R3    with conversation search off first, a message never enters the index
//  1     conversation_get needs the writer's agent_id, else agent_id_mismatch
//  2,4   conversation_list returns first_message and the writer's email
//  3     an overwrite reply has no conversation_search_skipped field
//  6     short messages are never indexed, so they get no "skipped" field either
//  8     context_search misses promoted memories; knowledgebase_search finds them; the MCP
//        delete answers memory_is_promoted; REST DELETE /promoted-memories/{id} works;
//        promoted rows are listed under "promoted_memories"
//  9     /auth/me/usage and /billing/summary refuse an API key (401)
//  10    a save straight after conversation_create can answer not_found
//  11    cleaning with "(message removed)" creates no memory; "[taken back]" invents one
//  12    memory_add stores text as given; memory_update changes text only, keeps metadata
//  13    a Viewer's context_search returns a deleted conversation's text
//  trap 4 a failed store gives an empty bucket in context_search, but an error in
//         memory_search and knowledgebase_search
//  trap 5 a search never returns the conversation whose id it passes
//  trap 7 every context_search query is kept in the search log
import { createHash, randomBytes } from "node:crypto";
import type { MekoTransport } from "../meko/types.ts";

type Role = "owner" | "maintainer" | "contributor" | "viewer";
type Store = "conversation" | "memory" | "knowledge_base";

type Msg = { message_id: string; input: string; output: string; created_at: number; seed?: string };
type Conv = {
  id: string; agent_id: string; user: string; title: string | null; created_at: number; visible_at: number;
  messages: Map<string, Msg>; deleted_at?: number; deleted_while_opted_out?: boolean;
};
type Mem = {
  id: string; data: string; agent_id: string | null; user: string; metadata: Record<string, unknown>;
  created_at: number; updated_at: number; conversation_id: string | null; promoted_at?: number;
};
type IndexEntry = { conversation_id: string; message_id: string; text: string; user: string };
type DP = {
  id: string; name: string; owner: string; description: string; members: Map<string, Role>;
  optOut: boolean; deleted: boolean; isDefault: boolean;
  conversations: Map<string, Conv>; memories: Map<string, Mem>; promoted: Map<string, Mem>;
  kb: Map<string, { id: string; text: string }>; index: IndexEntry[];
  searchLog: { at: number; user: string; query: string }[];
  /** artifact_put: keyed by the SHA-256 of the bytes, so the same bytes twice are one artifact. */
  artifacts: Map<string, { filename: string; contentType: string; b64: string; at: number }>;
};
type Account = { id: string; name: string; email: string; created: number };

export type FakeOptions = {
  start?: string;
  extractionDelayMs?: number;
  /** Messages shorter than this (input + output) are never indexed (finding 6). */
  minIndexChars?: number;
  /** A deleted conversation leaves conversation_list after this long (B6: >54 min, <~3 h). */
  listHideAfterDeleteMs?: number;
  /** With search on, a deleted conversation's stored copy goes after this long. Default: never (not measured). */
  storedCopyRemovedAfterDeleteMs?: number;
  /** With search off, a deleted conversation leaves the list and its stored copy goes after this long (B8: >30, <=60 min). */
  optedOutRemovedAfterDeleteMs?: number;
  /** A deleted conversation leaves the search index after this long. Default: never (T4, B6). */
  indexRemovedAfterDeleteMs?: number;
  /** A save within this long of conversation_create answers not_found (finding 10). */
  createLagMs?: number;
  /** Datapacks an account may create. Deleted ones still count (portal, 18 Dec). */
  datapackLimit?: number;
};

export type Faults = {
  /** context_search returns an empty bucket for these stores, with no error (trap 4). */
  silentStoreFailure: Set<Store>;
  /** Deletes answer at once but take effect this much later. */
  deleteDelayMs: number;
  /** memory_delete_by_id and conversation_delete answer success but change nothing. */
  deletedWithoutDeleting: boolean;
  /** Between page 1 and page 2 of memory_get_all, a new memory appears. */
  totalsChangeDuringPaging: boolean;
  /** The next N saves answer "accepted" but are never written. */
  dropNextWrites: number;
  /** After this many calls, every call answers rate_limited. */
  rateLimitAfter: number;
  /** Quotas: turns, searches, memory adds. */
  quota: { turns: number; searches: number; memoryAdds: number };
  /** memory_add stores this instead of the text it was given. */
  rewordOnAdd: ((text: string) => string) | null;
  /** The next `times` overwrites of a saved message answer this error instead of saving. */
  failOverwrite: { code: string; detail: string; times: number } | null;
};

const DAY = new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
const STOP = new Set("a an the is are was were of for at in on to and or what which who whose how when where does do did this that it its with by from as be".split(" "));
const tokens = (s: string) => new Set(s.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length > 1 && !STOP.has(t)));
const score = (query: string, text: string) => {
  const q = tokens(query);
  if (q.size === 0) return 0;
  const t = tokens(text);
  let hit = 0;
  for (const w of q) if (t.has(w)) hit++;
  return hit / q.size;
};
const HIT = 0.5;
const hex = () => randomBytes(16).toString("hex");
const uuid = () => {
  const h = hex();
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
};
const err = (code: string, detail?: string) => (detail ? { error: code, detail } : { error: code });
const WRITE_TOOLS = new Set([
  "datapack_update", "datapack_delete", "conversation_create", "conversation_add_message", "conversation_delete",
  "memory_add", "memory_update", "memory_delete_by_id", "memory_promote", "knowledgebase_delete_document", "artifact_put",
]);
const SEARCH_TOOLS = new Set(["context_search", "memory_search", "knowledgebase_search"]);

/** What extraction makes of a saved turn. Mirrors what we saw on Meko Cloud. */
export function fakeExtract(input: string, output: string, day: string): string[] {
  if (input.trim() === "(message removed)" && output.trim() === "(message removed)") return [];
  if (/\[taken back\]/i.test(input + output)) {
    const label = input.match(/\bthe ((?:(?!\bthe\b).)+?) (?:is|was)\b/i)?.[1] ?? "information";
    return [`The ${label} is confidential`];
  }
  const m = input.match(/\bthe ((?:(?!\bthe\b).)+?) is (.+?)\.?\s*$/i);
  if (m) return [`User noted that the ${m[1]} is ${m[2]} on ${day}`];
  if ((input + output).length < 40) return [];
  return [`User said: ${input.trim()}`];
}

export class FakeMeko {
  readonly opts: Required<FakeOptions>;
  readonly faults: Faults = {
    silentStoreFailure: new Set(), deleteDelayMs: 0, deletedWithoutDeleting: false, totalsChangeDuringPaging: false,
    dropNextWrites: 0, rateLimitAfter: Infinity, quota: { turns: Infinity, searches: Infinity, memoryAdds: Infinity }, rewordOnAdd: null, failOverwrite: null,
  };
  now: number;
  calls = 0;
  readonly callLog: { at: number; user: string; kind: "tool" | "rest"; name: string; args: unknown }[] = [];
  readonly #accounts = new Map<string, Account>();
  readonly #tokens = new Map<string, string>();
  readonly #datapacks = new Map<string, DP>();
  #jobs: { at: number; seq: number; fn: () => void }[] = [];
  #seq = 0;
  readonly #used = new Map<string, { turns: number; searches: number; memoryAdds: number; datapacks: number }>();
  #pagingChanged = false;

  constructor(opts: FakeOptions = {}) {
    this.opts = {
      start: opts.start ?? "2026-12-18T12:00:00Z",
      extractionDelayMs: opts.extractionDelayMs ?? 11_000,
      minIndexChars: opts.minIndexChars ?? 40,
      listHideAfterDeleteMs: opts.listHideAfterDeleteMs ?? 2 * 3600_000,
      storedCopyRemovedAfterDeleteMs: opts.storedCopyRemovedAfterDeleteMs ?? Infinity,
      optedOutRemovedAfterDeleteMs: opts.optedOutRemovedAfterDeleteMs ?? 45 * 60_000,
      indexRemovedAfterDeleteMs: opts.indexRemovedAfterDeleteMs ?? Infinity,
      createLagMs: opts.createLagMs ?? 0,
      datapackLimit: opts.datapackLimit ?? 10,
    };
    this.now = Date.parse(this.opts.start);
  }

  // ---------- test helpers ----------

  /** Creates an account with a default datapack. Returns its API key and a transport. */
  account(name: string): { userId: string; apiKey: string; defaultDatapack: string; transport: MekoTransport } {
    const id = uuid();
    this.#accounts.set(id, { id, name, email: `${name}@example.test`, created: this.now });
    const apiKey = `mko_tkn_fake_${hex()}`;
    this.#tokens.set(apiKey, id);
    this.#used.set(id, { turns: 0, searches: 0, memoryAdds: 0, datapacks: 0 });
    const dp = this.#newDatapack(id, "meko_default_datapack", "", true);
    return { userId: id, apiKey, defaultDatapack: dp.id, transport: this.transport(apiKey) };
  }

  transport(apiKey: string): MekoTransport {
    return {
      callTool: async (name, args) => this.#tool(apiKey, name, args),
      rest: async (method, path) => this.#rest(apiKey, method, path),
    };
  }

  addMember(datapackId: string, userId: string, role: Role): void {
    this.#dp(datapackId).members.set(userId, role);
  }

  addKnowledgeFile(datapackId: string, text: string): string {
    const id = uuid();
    this.#dp(datapackId).kb.set(id, { id, text });
    return id;
  }

  /** After a memory is deleted, put it back after `afterMs` (a client hook sending it again). */
  bringBack(datapackId: string, memoryId: string, afterMs: number): void {
    const dp = this.#dp(datapackId);
    const m = dp.memories.get(memoryId);
    if (!m) throw new Error("no such memory");
    const copy = { ...m };
    this.#at(this.now + afterMs, () => dp.memories.set(copy.id, copy));
  }

  advance(ms: number): void {
    const until = this.now + ms;
    for (;;) {
      this.#jobs.sort((a, b) => a.at - b.at || a.seq - b.seq);
      const next = this.#jobs[0];
      if (!next || next.at > until) break;
      this.#jobs.shift();
      this.now = Math.max(this.now, next.at);
      next.fn();
    }
    this.now = until;
  }

  searchLog(datapackId: string): readonly { at: number; user: string; query: string }[] {
    return this.#dp(datapackId).searchLog;
  }

  /** Everything the fake holds, as text: for leak tests. */
  dump(): string {
    return JSON.stringify([...this.#datapacks.values()].map((d) => ({
      ...d, members: [...d.members], conversations: [...d.conversations.values()].map((c) => ({ ...c, messages: [...c.messages.values()] })),
      memories: [...d.memories.values()], promoted: [...d.promoted.values()], kb: [...d.kb.values()],
    })));
  }

  // ---------- internals ----------

  #at(at: number, fn: () => void): void {
    this.#jobs.push({ at, seq: this.#seq++, fn });
  }

  #dp(id: string): DP {
    const dp = this.#datapacks.get(id);
    if (!dp) throw new Error(`fake: no datapack ${id}`);
    return dp;
  }

  #newDatapack(owner: string, name: string, description: string, isDefault = false): DP {
    const dp: DP = {
      id: uuid(), name, owner, description, members: new Map([[owner, "owner"]]), optOut: false, deleted: false, isDefault,
      conversations: new Map(), memories: new Map(), promoted: new Map(), kb: new Map(), index: [], searchLog: [], artifacts: new Map(),
    };
    this.#datapacks.set(dp.id, dp);
    return dp;
  }

  #access(user: string, datapackId: unknown): { dp: DP; role: Role } | { error: ReturnType<typeof err> } {
    const dp = typeof datapackId === "string" ? this.#datapacks.get(datapackId) : undefined;
    const role = dp?.members.get(user);
    if (!dp || dp.deleted || !role) return { error: err("datapack_access_denied", `account ${user} has no access to datapack ${String(datapackId)}`) };
    return { dp, role };
  }

  #day(): string {
    return DAY.format(new Date(this.now));
  }

  #listed(c: Conv): boolean {
    if (c.deleted_at === undefined) return true;
    const after = c.deleted_while_opted_out ? Math.min(this.opts.listHideAfterDeleteMs, this.opts.optedOutRemovedAfterDeleteMs) : this.opts.listHideAfterDeleteMs;
    return this.now - c.deleted_at < after;
  }
  #stored(c: Conv): boolean {
    if (c.deleted_at === undefined) return true;
    const after = c.deleted_while_opted_out ? this.opts.optedOutRemovedAfterDeleteMs : this.opts.storedCopyRemovedAfterDeleteMs;
    return this.now - c.deleted_at < after;
  }
  #indexed(dp: DP, e: IndexEntry): boolean {
    const c = dp.conversations.get(e.conversation_id);
    return !c || c.deleted_at === undefined || this.now - c.deleted_at < this.opts.indexRemovedAfterDeleteMs;
  }

  #memOut(m: Mem) {
    return {
      id: m.id, memory: m.data, data: m.data, hash: createHash("md5").update(m.data).digest("hex"), metadata: m.metadata,
      created_at: new Date(m.created_at).toISOString(), updated_at: new Date(m.updated_at).toISOString(),
      user_id: m.user, agent_id: m.agent_id, conversation_id: m.conversation_id,
    };
  }

  #rest(apiKey: string, method: string, path: string): { status: number; body: unknown } {
    const user = this.#tokens.get(apiKey);
    this.callLog.push({ at: this.now, user: user ?? "?", kind: "rest", name: `${method} ${path}`, args: null });
    if (!user) return { status: 401, body: { data: null, error: { code: "UNAUTHORIZED", message: "invalid or expired token" } } };
    const [p, q] = path.split("?");
    if (method === "GET" && (p === "/auth/me/usage" || p === "/billing/summary")) {
      // These take a portal login token only, not an API key (finding 9).
      return { status: 401, body: { data: null, error: { code: "UNAUTHORIZED", message: "invalid or expired token" } } };
    }
    const m = method === "DELETE" ? p!.match(/^\/promoted-memories\/([^/]+)$/) : null;
    if (m) {
      const datapackId = new URLSearchParams(q ?? "").get("datapack_id");
      const a = this.#access(user, datapackId);
      if ("error" in a) return { status: 403, body: { data: null, error: { code: "FORBIDDEN", message: a.error.error } } };
      if (a.role !== "owner" && a.role !== "maintainer") return { status: 403, body: { data: null, error: { code: "FORBIDDEN", message: "owner or maintainer only" } } };
      const id = decodeURIComponent(m[1]!);
      if (!a.dp.promoted.has(id)) return { status: 404, body: { data: null, error: { code: "NOT_FOUND", message: "promoted memory not found" } } };
      a.dp.promoted.delete(id);
      return { status: 200, body: { data: { deleted: true } } };
    }
    return { status: 404, body: { data: null, error: { code: "NOT_FOUND", message: "no such route" } } };
  }

  #tool(apiKey: string, name: string, args: Record<string, unknown>): unknown {
    const user = this.#tokens.get(apiKey);
    this.calls++;
    this.callLog.push({ at: this.now, user: user ?? "?", kind: "tool", name, args });
    if (!user) return { __isError: true, body: "invalid_token" };
    if (this.calls > this.faults.rateLimitAfter) return err("rate_limited", "Too many requests");
    const used = this.#used.get(user)!;
    if (SEARCH_TOOLS.has(name)) {
      if (used.searches >= this.faults.quota.searches) return err("quota_exceeded", "search allowance used up");
      used.searches++;
    }
    const s = (k: string) => (typeof args[k] === "string" ? (args[k] as string) : undefined);

    if (name === "datapack_list") {
      return [...this.#datapacks.values()]
        .filter((d) => !d.deleted && d.members.has(user))
        .map((d) => ({ datapack_id: d.id, datapack_name: d.name, description: d.description, grant: d.members.get(user), user_id: d.owner, datapack_owner_email_id: this.#accounts.get(d.owner)?.email }));
    }
    if (name === "datapack_create") {
      if (used.datapacks >= this.opts.datapackLimit) return err("datapack_limit_reached", "Your plan allows no more datapacks. Deleted datapacks still count.");
      const n = s("name") ?? "";
      if ([...this.#datapacks.values()].some((d) => !d.deleted && d.name === n)) return err("datapack_name_taken");
      used.datapacks++;
      const dp = this.#newDatapack(user, n, s("description") ?? "");
      return { datapack_id: dp.id, agent_id: "meko_agent", name: n };
    }

    const a = this.#access(user, args["datapack_id"]);
    if ("error" in a) return a.error;
    const { dp, role } = a;
    if (WRITE_TOOLS.has(name) && role === "viewer") return err("read_only_access", "Viewers cannot write to this datapack");

    switch (name) {
      case "datapack_describe":
        return {
          datapack_id: dp.id, datapack_name: dp.name, description: dp.description, grant: role,
          conversation_search_opt_out: dp.optOut, memory_count: dp.memories.size, collective_memory_count: dp.promoted.size,
        };
      case "datapack_update": {
        if (role !== "owner" && role !== "maintainer") return err("FORBIDDEN");
        const out: Record<string, unknown> = {};
        if (typeof args["conversation_search_opt_out"] === "boolean") out["conversation_search_opt_out"] = dp.optOut = args["conversation_search_opt_out"] as boolean;
        if (s("name")) out["name"] = dp.name = s("name")!;
        if (s("description")) out["description"] = dp.description = s("description")!;
        return Object.keys(out).length ? out : { status: "nothing_to_update" };
      }
      case "datapack_delete": {
        if (role !== "owner") return err("FORBIDDEN", "Only the owner can delete a datapack");
        if (dp.isDefault) return err("DEFAULT_DATAPACK", "The default datapack cannot be deleted");
        const mine = [...this.#datapacks.values()].filter((d) => !d.deleted && d.owner === user);
        if (mine.length <= 1) return err("LAST_DATAPACK", "A user's last datapack can't be deleted");
        dp.deleted = true;
        return { message: "datapack deleted", deletion: { datapack_id: dp.id, stage: "queued", attempts: 0, requested_at: new Date(this.now).toISOString() } };
      }
      case "conversation_create": {
        const sid = s("session_id");
        const id = sid && /^[0-9a-f]{32}$/.test(sid) ? sid : sid ? createHash("sha256").update(sid).digest("hex").slice(0, 32) : hex();
        if (!dp.conversations.has(id)) {
          dp.conversations.set(id, {
            id, agent_id: s("agent_id") ?? "meko_agent", user, title: s("title") ?? null, created_at: this.now,
            visible_at: this.now + this.opts.createLagMs, messages: new Map(),
          });
        }
        return { id, agent_id: s("agent_id") ?? "meko_agent", datapack_id: dp.id };
      }
      case "conversation_add_message": {
        const c = dp.conversations.get(s("conversation_id") ?? "");
        if (!c || this.now < c.visible_at || c.deleted_at !== undefined) return err("not_found", `Conversation ${s("conversation_id")} not found`);
        if ((s("agent_id") ?? "meko_agent") !== c.agent_id) return err("agent_id_mismatch", `Conversation ${c.id} belongs to agent '${c.agent_id}'`);
        if (used.turns >= this.faults.quota.turns) return err("quota_exceeded", "turn allowance used up");
        used.turns++;
        const seed = s("seed");
        const message_id = seed ? createHash("sha256").update(`${c.id}:${seed}`).digest("hex").slice(0, 32) : hex();
        const overwrite = c.messages.has(message_id);
        if (overwrite && this.faults.failOverwrite && this.faults.failOverwrite.times > 0) {
          this.faults.failOverwrite.times--;
          used.turns--;
          return err(this.faults.failOverwrite.code, this.faults.failOverwrite.detail);
        }
        const input = s("input") ?? "";
        const output = s("output") ?? "";
        const long = input.length + output.length >= this.opts.minIndexChars;
        const reply: Record<string, unknown> = { status: "accepted", message_id, conversation_id: c.id };
        // Finding 3: only a first save reports the skip. Finding 6: short turns are never indexed.
        if (!overwrite && dp.optOut && long) reply["conversation_search_skipped"] = "datapack_opted_out";
        if (this.faults.dropNextWrites > 0) {
          this.faults.dropNextWrites--;
          return reply;
        }
        c.messages.set(message_id, { message_id, input, output, created_at: this.now, ...(seed ? { seed } : {}) });
        // R1: an overwrite changes the stored copy, never the index. R3: opt-out keeps new text out.
        if (!overwrite && !dp.optOut && long) dp.index.push({ conversation_id: c.id, message_id, text: `${input}\n${output}`, user });
        const day = this.#day();
        this.#at(this.now + this.opts.extractionDelayMs, () => {
          for (const text of fakeExtract(input, output, day)) {
            const id = uuid();
            dp.memories.set(id, { id, data: text, agent_id: c.agent_id, user, metadata: { meko_datapack_id: dp.id }, created_at: this.now, updated_at: this.now, conversation_id: c.id });
          }
        });
        return reply;
      }
      case "conversation_get": {
        const c = dp.conversations.get(s("conversation_id") ?? "");
        if (!c || !this.#stored(c)) return err("not_found", `Conversation ${s("conversation_id")} not found`);
        const agent = s("agent_id") ?? "meko_agent";
        if (agent !== c.agent_id) return err("agent_id_mismatch", `Conversation ${c.id} belongs to agent '${c.agent_id}', not '${agent}'. Use the agent_id that created the conversation.`);
        const msgs = [...c.messages.values()].sort((x, y) => x.created_at - y.created_at);
        const offset = Number(args["offset"] ?? 0);
        const limit = Number(args["limit"] ?? 100);
        return {
          id: c.id, agent_id: c.agent_id, title: c.title, metadata: {}, message_count: msgs.length,
          ...(args["include_messages"] ? { messages: msgs.slice(offset, offset + limit).map((m) => ({ message_id: m.message_id, conversation_id: c.id, input: m.input, output: m.output, reasoning: null, plan: null, metadata: {}, created_at: new Date(m.created_at).toISOString() })) } : {}),
        };
      }
      case "conversation_list": {
        const all = [...dp.conversations.values()].filter((c) => this.#listed(c) && this.now >= c.visible_at)
          .sort((x, y) => y.created_at - x.created_at);
        const offset = Number(args["offset"] ?? 0);
        const limit = Math.min(200, Number(args["limit"] ?? 20));
        const page = all.slice(offset, offset + limit);
        return {
          conversations: page.map((c) => {
            const first = [...c.messages.values()][0];
            return {
              id: c.id, agent_id: c.agent_id, title: c.title, started_at: new Date(c.created_at).toISOString(),
              first_message: first?.input ?? null, messages: c.messages.size, user_id: c.user, user_email_id: this.#accounts.get(c.user)?.email,
            };
          }),
          datapack_id: dp.id, datapack_name: dp.name, has_more: offset + limit < all.length, limit, offset,
        };
      }
      case "conversation_delete": {
        const c = dp.conversations.get(s("conversation_id") ?? "");
        if (!c) return err("not_found");
        if ((s("agent_id") ?? "meko_agent") !== c.agent_id) return err("agent_id_mismatch");
        if (!this.faults.deletedWithoutDeleting) {
          const apply = () => { c.deleted_at = this.now; c.deleted_while_opted_out = dp.optOut; };
          if (this.faults.deleteDelayMs > 0) this.#at(this.now + this.faults.deleteDelayMs, apply);
          else apply();
        }
        return { status: "deleted", conversation_id: c.id };
      }
      case "memory_get_all": {
        const pageSize = Math.min(100, Number(args["page_size"] ?? 20));
        const page = Number(args["page"] ?? 1);
        if (this.faults.totalsChangeDuringPaging && page >= 2 && !this.#pagingChanged) {
          this.#pagingChanged = true;
          const id = uuid();
          dp.memories.set(id, { id, data: "A memory written while you were paging", agent_id: "someone_else", user, metadata: {}, created_at: this.now, updated_at: this.now, conversation_id: null });
        }
        const pool = args["promoted"] ? [...dp.promoted.values()] : [...dp.memories.values()];
        const visible = role === "owner" || role === "maintainer" || args["promoted"] ? pool : pool.filter((m) => m.user === user);
        visible.sort((x, y) => x.created_at - y.created_at || x.id.localeCompare(y.id));
        const rows = visible.slice((page - 1) * pageSize, page * pageSize);
        const base = { total: visible.length, page, page_size: pageSize, total_pages: Math.max(1, Math.ceil(visible.length / pageSize)) };
        if (args["promoted"]) {
          return { criteria: { datapack_id: dp.id, page, page_size: pageSize }, promoted_memories: rows.map((m) => ({ id: m.id, agent_id: m.agent_id, data: m.data, created_at: new Date(m.created_at).toISOString(), promoted_to_kb_at: new Date(m.promoted_at ?? this.now).toISOString() })), ...base };
        }
        return { results: rows.map((m) => this.#memOut(m)), ...base };
      }
      case "memory_get_by_id": {
        const id = s("memory_id") ?? "";
        if (dp.promoted.has(id)) return err("memory_is_promoted");
        const m = dp.memories.get(id);
        if (!m || m.user !== user) return err("not_found");
        if ((s("agent_id") ?? null) !== m.agent_id) return err("agent_id_mismatch");
        return this.#memOut(m);
      }
      case "memory_add": {
        if (used.memoryAdds >= this.faults.quota.memoryAdds) return err("quota_exceeded", "memory add allowance used up");
        used.memoryAdds++;
        const given = s("text") ?? "";
        const text = this.faults.rewordOnAdd ? this.faults.rewordOnAdd(given) : given;
        let metadata: Record<string, unknown> = {};
        try {
          metadata = s("metadata") ? (JSON.parse(s("metadata")!) as Record<string, unknown>) : {};
        } catch {
          return err("invalid_metadata");
        }
        const id = uuid();
        dp.memories.set(id, { id, data: text, agent_id: s("agent_id") ?? "meko_agent", user, metadata: { ...metadata, meko_datapack_id: dp.id }, created_at: this.now, updated_at: this.now, conversation_id: s("conversation_id") ?? null });
        return { results: [{ id, memory: text, event: "ADD", actor_id: null, role: "user" }] };
      }
      case "memory_update": {
        const id = s("memory_id") ?? "";
        if (dp.promoted.has(id)) return err("memory_is_promoted");
        const m = dp.memories.get(id);
        if (!m || m.user !== user) return err("not_found");
        if ((s("agent_id") ?? null) !== m.agent_id) return err("agent_id_mismatch");
        m.data = s("text") ?? m.data;
        m.updated_at = this.now;
        return { message: "Memory updated successfully!" };
      }
      case "memory_delete_by_id": {
        const id = s("memory_id") ?? "";
        if (dp.promoted.has(id)) return err("memory_is_promoted", `Memory ${id} was promoted to the datapack's shared knowledge base and evicted from the private memory store, so deletion cannot reach it.`);
        const m = dp.memories.get(id);
        if (!m) return err("not_found");
        if (m.user !== user || (s("agent_id") ?? null) !== m.agent_id) return err("agent_id_mismatch", "Use the agent_id that wrote the memory");
        if (!this.faults.deletedWithoutDeleting) {
          if (this.faults.deleteDelayMs > 0) this.#at(this.now + this.faults.deleteDelayMs, () => dp.memories.delete(id));
          else dp.memories.delete(id);
        }
        return { message: "Memory deleted successfully!" };
      }
      case "memory_promote": {
        if (role !== "owner" && role !== "maintainer") return err("FORBIDDEN", "403 FORBIDDEN");
        const ids = Array.isArray(args["memory_ids"]) ? (args["memory_ids"] as string[]) : [];
        const inserted: string[] = [];
        const notFound: string[] = [];
        for (const id of ids) {
          const m = dp.memories.get(id);
          if (!m) { notFound.push(id); continue; }
          dp.memories.delete(id);
          dp.promoted.set(id, { ...m, promoted_at: this.now });
          inserted.push(id);
        }
        return { inserted_ids: inserted, updated_ids: [], not_found_ids: notFound };
      }
      case "memory_search": {
        if (this.faults.silentStoreFailure.has("memory")) return err("memory_store_unavailable", "memory search failed");
        const q = s("query") ?? "";
        const results = [...dp.memories.values()].filter((m) => m.user === user)
          .map((m) => ({ m, sc: score(q, m.data) })).filter((x) => x.sc >= HIT).sort((x, y) => y.sc - x.sc)
          .slice(0, Number(args["limit"] ?? 10)).map((x) => ({ ...this.#memOut(x.m), score: x.sc }));
        return { results };
      }
      case "knowledgebase_delete_document": {
        if (role !== "owner" && role !== "maintainer") return err("FORBIDDEN", "403: not the owner, a maintainer or the uploader");
        const id = s("document_id") ?? "";
        if (!dp.kb.has(id)) return err("not_found", "404: no such document in this datapack");
        dp.kb.delete(id);
        return { deleted: true, document_id: id, s3_deleted: true };
      }
      case "knowledgebase_search": {
        if (this.faults.silentStoreFailure.has("knowledge_base")) return err("knowledge_base_unavailable", "knowledge base search failed");
        const q = s("query") ?? "";
        const docs = [
          // Shape as seen live on 18 Dec 2026 for a promoted memory: the text is chunk_text, the
          // memory id only in metadata_filters, and document_id is NOT the memory id. Files: only
          // chunk_text and document_id are relied on (no live file reply recorded yet).
          ...[...dp.kb.values()].map((d) => ({ id: `chunk-${d.id}`, chunk_text: d.text, document_id: d.id, metadata_filters: { source: "document" } })),
          ...[...dp.promoted.values()].map((m) => ({ id: `chunk-${m.id}`, chunk_text: m.data, document_id: `doc-${m.id}`, metadata_filters: { source: "memory", agent_id: m.agent_id, memory_id: m.id } })),
        ];
        const results = docs.map((d) => ({ d, sc: score(q, d.chunk_text) })).filter((x) => x.sc >= HIT).sort((x, y) => y.sc - x.sc)
          .slice(0, Number(args["limit"] ?? 10)).map((x) => ({ ...x.d, rerank_score: x.sc, match_type: "hybrid" }));
        return { results, count: results.length };
      }
      case "context_search": {
        const q = s("query") ?? "";
        dp.searchLog.push({ at: this.now, user, query: q });
        const own = s("conversation_id");
        const source = s("force_source") ?? "auto";
        const want = (st: Store) => source === "auto" || source === st;
        const limit = Number(args["limit"] ?? 10);
        const fail = this.faults.silentStoreFailure;
        const results: Record<string, unknown>[] = [];
        if (want("conversation") && !fail.has("conversation")) {
          // Trap 5: never the conversation whose id the search passes. Finding 13: any member sees all.
          for (const e of dp.index) {
            if (e.conversation_id === own || !this.#indexed(dp, e)) continue;
            const sc = score(q, e.text);
            if (sc >= HIT) results.push({ source: "conversation", conversation_id: e.conversation_id, message_id: e.message_id, text: e.text, score: sc });
          }
        }
        if (want("memory") && !fail.has("memory")) {
          // Meko keeps the memory bucket's hybrid-ranked TopK (no relevance floor, per Meko's
          // server instructions), so it answers with the nearest memories even when none match.
          const mems = [...dp.memories.values()].filter((m) => m.user === user).map((m) => ({ m, sc: score(q, m.data) }))
            .sort((x, y) => y.sc - x.sc).slice(0, limit);
          for (const { m, sc } of mems) results.push({ source: "memory", id: m.id, memory: m.data, score: sc });
        }
        if (want("knowledge_base") && !fail.has("knowledge_base")) {
          // Finding 8: promoted memories are NOT returned here.
          for (const d of dp.kb.values()) {
            const sc = score(q, d.text);
            if (sc >= HIT) results.push({ source: "knowledge_base", document_id: d.id, content: d.text, score: sc });
          }
        }
        results.sort((x, y) => (y["score"] as number) - (x["score"] as number));
        return { results: results.slice(0, limit * 3), match_quality: results.length ? "high" : "none", token_savings: {}, agent_hint: "" };
      }
      case "artifact_put": {
        const b64 = s("content_base64") ?? "";
        const hash = createHash("sha256").update(Buffer.from(b64, "base64")).digest("hex");
        if (!dp.artifacts.has(hash)) dp.artifacts.set(hash, { filename: s("filename") ?? "file", contentType: s("content_type") ?? "application/octet-stream", b64, at: this.now });
        return { content_hash: hash, filename: dp.artifacts.get(hash)!.filename, size_bytes: Buffer.from(b64, "base64").length };
      }
      case "artifact_get": {
        const a = dp.artifacts.get(s("content_hash") ?? "");
        if (!a) return err("not_found", "No artifact with that hash");
        return { content_hash: s("content_hash"), filename: a.filename, content_type: a.contentType, content_base64: a.b64 };
      }
      default:
        return { __isError: true, body: `Unknown tool ${name}` };
    }
  }
}
