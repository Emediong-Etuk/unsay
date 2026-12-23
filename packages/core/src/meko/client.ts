// The Meko client. Every call goes through one place, which:
//  1. refuses tools the client is not allowed to use (Finder and Checker cannot write or delete),
//  2. checks the outgoing request for the job's words (the guard),
//  3. counts the call and enforces the spending limit,
//  4. turns Meko's error replies into a Result instead of trusting them as data.
//
// Finder and Checker get a MekoReader: it has no write or delete methods, and its core
// refuses every non-read tool at runtime. Only the Remover gets a MekoWriter.
// Neither can call datapack_delete: that lives in one guarded function (remover/move).
import { randomBytes } from "node:crypto";
import type { WordsGuard } from "../guard.ts";
import type { UsageMeter } from "./usage.ts";
import type {
  ContextSearchReply, Conversation, ConversationPage, Datapack, Memory, MemoryPage, MekoError,
  MekoTransport, PromotedMemory, Result, SaveReply,
} from "./types.ts";

export const freshId = (): string => randomBytes(16).toString("hex");

export const READ_TOOLS: ReadonlySet<string> = new Set([
  "datapack_list", "datapack_describe", "conversation_list", "conversation_get", "memory_get_all",
  "memory_get_by_id", "context_search", "memory_search", "knowledgebase_search", "artifact_get",
]);
export const WRITE_TOOLS: ReadonlySet<string> = new Set([
  "datapack_create", "datapack_update", "conversation_create", "conversation_add_message", "memory_add",
  "memory_update", "memory_delete_by_id", "conversation_delete", "memory_promote", "knowledgebase_delete_document",
  "artifact_put",
]);
const READ_REST = /^GET /;
const WRITE_REST = /^DELETE \/promoted-memories\//;

export class ToolNotAllowed extends Error {
  constructor(tool: string) {
    super(`This client may not call ${tool}.`);
    this.name = "ToolNotAllowed";
  }
}

/** Meko answers errors as {"error": "code", "detail": "..."} in a normal reply, or as an MCP error. */
export function asError(body: unknown, status?: number): MekoError | null {
  if (body && typeof body === "object") {
    const b = body as Record<string, unknown>;
    if (typeof b["error"] === "string") return { code: b["error"], detail: typeof b["detail"] === "string" ? b["detail"] : undefined, status };
    if (b["error"] && typeof b["error"] === "object") {
      const e = b["error"] as Record<string, unknown>;
      return { code: String(e["code"] ?? "error"), detail: typeof e["message"] === "string" ? e["message"] : undefined, status };
    }
    if (b["__isError"] === true) return { code: "tool_error", detail: typeof b["body"] === "string" ? b["body"] : JSON.stringify(b["body"]), status };
  }
  if (status !== undefined && status >= 400) return { code: `http_${status}`, status };
  return null;
}

class Core {
  readonly transport: MekoTransport;
  readonly guard: WordsGuard;
  readonly meter: UsageMeter;
  readonly tools: ReadonlySet<string>;
  readonly rest: RegExp[];

  constructor(transport: MekoTransport, guard: WordsGuard, meter: UsageMeter, tools: ReadonlySet<string>, rest: RegExp[]) {
    this.transport = transport;
    this.guard = guard;
    this.meter = meter;
    this.tools = tools;
    this.rest = rest;
  }

  async tool<T>(name: string, args: Record<string, unknown>): Promise<Result<T>> {
    if (!this.tools.has(name)) throw new ToolNotAllowed(name);
    this.guard.check(name, args);
    this.meter.charge(name);
    let body: unknown;
    try {
      body = await this.transport.callTool(name, args);
    } catch (e) {
      return { ok: false, error: { code: "network", detail: e instanceof Error ? e.message : String(e) } };
    }
    const err = asError(body);
    return err ? { ok: false, error: err } : { ok: true, value: body as T };
  }

  async restCall<T>(method: "GET" | "DELETE", path: string): Promise<Result<T>> {
    const key = `${method} ${path}`;
    if (!this.rest.some((r) => r.test(key))) throw new ToolNotAllowed(key);
    this.guard.check(key, path);
    this.meter.charge(`REST ${method} ${path.split("?")[0]!.replace(/[0-9a-f-]{32,36}/g, "{id}")}`);
    let res: { status: number; body: unknown };
    try {
      res = await this.transport.rest(method, path);
    } catch (e) {
      return { ok: false, error: { code: "network", detail: e instanceof Error ? e.message : String(e) } };
    }
    const err = asError(res.body, res.status);
    return err ? { ok: false, error: err } : { ok: true, value: res.body as T };
  }
}

// Cores are kept out of reach of the objects handed to Finder and Checker.
const cores = new WeakMap<MekoReader, Core>();
const core = (c: MekoReader): Core => cores.get(c)!;

function rowsOf(body: unknown, key: string): unknown[] {
  if (Array.isArray(body)) return body;
  const b = (body ?? {}) as Record<string, unknown>;
  const v = b[key] ?? b["results"] ?? b["memories"] ?? b["items"];
  return Array.isArray(v) ? v : [];
}

export type SearchOptions = { agentId?: string; conversationId?: string; forceSource?: "auto" | "conversation" | "memory" | "knowledge_base"; limit?: number };

export class MekoReader {
  constructor(transport: MekoTransport, guard: WordsGuard, meter: UsageMeter, tools: ReadonlySet<string> = READ_TOOLS, rest: RegExp[] = [READ_REST]) {
    cores.set(this, new Core(transport, guard, meter, tools, rest));
  }

  get usage(): UsageMeter {
    return core(this).meter;
  }

  async datapackList(): Promise<Result<Datapack[]>> {
    const r = await core(this).tool<unknown>("datapack_list", { conversation_id: freshId() });
    return r.ok ? { ok: true, value: rowsOf(r.value, "datapacks") as Datapack[] } : r;
  }

  datapackDescribe(datapackId: string): Promise<Result<Datapack>> {
    return core(this).tool("datapack_describe", { conversation_id: freshId(), datapack_id: datapackId });
  }

  async conversationList(datapackId: string, opts: { limit?: number; offset?: number; agentId?: string } = {}): Promise<Result<ConversationPage>> {
    const r = await core(this).tool<Record<string, unknown>>("conversation_list", {
      conversation_id: freshId(), datapack_id: datapackId, limit: opts.limit ?? 200, offset: opts.offset ?? 0, agent_id: opts.agentId,
    });
    if (!r.ok) return r;
    return { ok: true, value: {
      conversations: rowsOf(r.value, "conversations") as ConversationPage["conversations"],
      has_more: r.value["has_more"] === true,
      limit: Number(r.value["limit"] ?? opts.limit ?? 200),
      offset: Number(r.value["offset"] ?? opts.offset ?? 0),
    } };
  }

  /** Needs the agent_id that wrote the conversation, or Meko answers agent_id_mismatch (finding 1). */
  conversationGet(datapackId: string, conversationId: string, writerAgentId: string, opts: { limit?: number; offset?: number } = {}): Promise<Result<Conversation>> {
    return core(this).tool("conversation_get", {
      conversation_id: conversationId, agent_id: writerAgentId, datapack_id: datapackId,
      include_messages: true, limit: opts.limit ?? 100, offset: opts.offset ?? 0,
    });
  }

  async memoryPage(datapackId: string, page: number, pageSize = 100, opts: { promoted?: boolean; agentId?: string } = {}): Promise<Result<MemoryPage>> {
    const r = await core(this).tool<Record<string, unknown>>("memory_get_all", {
      conversation_id: freshId(), datapack_id: datapackId, page, page_size: pageSize, promoted: opts.promoted ?? false, agent_id: opts.agentId,
    });
    if (!r.ok) return r;
    // Promoted rows come back under "promoted_memories" (finding 8).
    const rows = rowsOf(r.value, opts.promoted ? "promoted_memories" : "results") as Memory[];
    const total = typeof r.value["total"] === "number" ? (r.value["total"] as number) : null;
    return { ok: true, value: { rows, total, total_pages: Number(r.value["total_pages"] ?? 1), page, page_size: pageSize } };
  }

  memoryGetById(datapackId: string, memoryId: string, agentId: string): Promise<Result<Memory & { memory?: string }>> {
    return core(this).tool("memory_get_by_id", { conversation_id: freshId(), datapack_id: datapackId, memory_id: memoryId, agent_id: agentId });
  }

  /** Reads back a stored file by its SHA-256 (artifact_get). Small files come back inline. */
  async artifactGet(datapackId: string, contentHash: string, agentId: string): Promise<Result<{ bytes: Buffer; filename: string | null; contentType: string | null }>> {
    const r = await core(this).tool<Record<string, unknown>>("artifact_get", { conversation_id: freshId(), datapack_id: datapackId, content_hash: contentHash, agent_id: agentId });
    if (!r.ok) return r;
    const b64 = r.value["content_base64"];
    if (typeof b64 !== "string") return { ok: false, error: { code: "not_inline", detail: "The artifact did not come back inline." } };
    return { ok: true, value: { bytes: Buffer.from(b64, "base64"), filename: (r.value["filename"] as string) ?? null, contentType: (r.value["content_type"] as string) ?? null } };
  }

  /** Always a fresh session id unless one is given: a search never returns its own conversation (trap 5). */
  contextSearch(datapackId: string, query: string, opts: SearchOptions = {}): Promise<Result<ContextSearchReply>> {
    return core(this).tool("context_search", {
      query, conversation_id: opts.conversationId ?? freshId(), datapack_id: datapackId,
      agent_id: opts.agentId, force_source: opts.forceSource ?? "auto", limit: opts.limit ?? 10,
    });
  }

  memorySearch(datapackId: string, query: string, opts: SearchOptions = {}): Promise<Result<Record<string, unknown>>> {
    return core(this).tool("memory_search", {
      query, conversation_id: opts.conversationId ?? freshId(), datapack_id: datapackId, agent_id: opts.agentId, limit: opts.limit ?? 10,
    });
  }

  knowledgebaseSearch(datapackId: string, query: string, opts: SearchOptions = {}): Promise<Result<Record<string, unknown>>> {
    return core(this).tool("knowledgebase_search", {
      query, conversation_id: opts.conversationId ?? freshId(), datapack_id: datapackId, agent_id: opts.agentId, limit: opts.limit ?? 10,
    });
  }
}

export class MekoWriter extends MekoReader {
  constructor(transport: MekoTransport, guard: WordsGuard, meter: UsageMeter) {
    super(transport, guard, meter, new Set([...READ_TOOLS, ...WRITE_TOOLS]), [READ_REST, WRITE_REST]);
  }

  datapackCreate(name: string, description: string): Promise<Result<{ datapack_id: string; name: string }>> {
    return core(this).tool("datapack_create", { conversation_id: freshId(), name, description });
  }

  setConversationSearchOptOut(datapackId: string, optOut: boolean): Promise<Result<{ conversation_search_opt_out: boolean }>> {
    return core(this).tool("datapack_update", { conversation_id: freshId(), datapack_id: datapackId, conversation_search_opt_out: optOut });
  }

  conversationCreate(datapackId: string, agentId: string, title: string, sessionId = freshId()): Promise<Result<{ id: string }>> {
    return core(this).tool("conversation_create", { agent_id: agentId, datapack_id: datapackId, session_id: sessionId, title });
  }

  /** "accepted" is not proof: read it back (trap 10). */
  addMessage(datapackId: string, conversationId: string, agentId: string, seed: string, input: string, output: string): Promise<Result<SaveReply>> {
    return core(this).tool("conversation_add_message", { conversation_id: conversationId, agent_id: agentId, datapack_id: datapackId, seed, input, output });
  }

  async memoryAdd(datapackId: string, agentId: string, text: string, metadata?: Record<string, unknown>): Promise<Result<{ id: string; memory: string }[]>> {
    const r = await core(this).tool<Record<string, unknown>>("memory_add", {
      conversation_id: freshId(), datapack_id: datapackId, agent_id: agentId, text,
      metadata: metadata ? JSON.stringify(metadata) : undefined,
    });
    return r.ok ? { ok: true, value: rowsOf(r.value, "results") as { id: string; memory: string }[] } : r;
  }

  memoryUpdate(datapackId: string, memoryId: string, agentId: string, text: string): Promise<Result<unknown>> {
    return core(this).tool("memory_update", { conversation_id: freshId(), datapack_id: datapackId, memory_id: memoryId, agent_id: agentId, text });
  }

  memoryDelete(datapackId: string, memoryId: string, agentId: string): Promise<Result<unknown>> {
    return core(this).tool("memory_delete_by_id", { conversation_id: freshId(), datapack_id: datapackId, memory_id: memoryId, agent_id: agentId });
  }

  conversationDelete(datapackId: string, conversationId: string, agentId: string): Promise<Result<{ status: string }>> {
    return core(this).tool("conversation_delete", { conversation_id: conversationId, agent_id: agentId, datapack_id: datapackId });
  }

  /** Stores a file in the datapack (artifact_put). The same bytes twice return the same artifact. */
  async artifactPut(datapackId: string, filename: string, bytes: Buffer, contentType: string, agentId: string): Promise<Result<{ contentHash: string }>> {
    const r = await core(this).tool<Record<string, unknown>>("artifact_put", {
      conversation_id: freshId(), datapack_id: datapackId, agent_id: agentId, filename, content_type: contentType, content_base64: bytes.toString("base64"),
    });
    if (!r.ok) return r;
    const h = r.value["content_hash"] ?? r.value["sha256"] ?? r.value["hash"];
    return typeof h === "string" ? { ok: true, value: { contentHash: h } } : { ok: false, error: { code: "no_hash", detail: "artifact_put answered without a content hash." } };
  }

  memoryPromote(datapackId: string, memoryIds: string[], agentId: string): Promise<Result<unknown>> {
    return core(this).tool("memory_promote", { conversation_id: freshId(), datapack_id: datapackId, memory_ids: memoryIds, agent_id: agentId });
  }

  /** Deletes one knowledge-base file. s3_deleted says whether the stored file went too (best effort). */
  kbDeleteDocument(datapackId: string, documentId: string): Promise<Result<{ deleted?: boolean; s3_deleted?: boolean }>> {
    return core(this).tool("knowledgebase_delete_document", { conversation_id: freshId(), datapack_id: datapackId, document_id: documentId });
  }

  /** REST, owner or maintainer (finding 8). The MCP delete refuses promoted memories. */
  promotedDelete(datapackId: string, memoryId: string): Promise<Result<unknown>> {
    return core(this).restCall("DELETE", `/promoted-memories/${encodeURIComponent(memoryId)}?datapack_id=${encodeURIComponent(datapackId)}`);
  }
}

export type PromotedList = PromotedMemory[];
