// Shapes of the Meko calls Unsay uses, as observed on Meko Cloud (see docs/MEKO_FINDINGS.md).

export interface MekoTransport {
  /** Calls an MCP tool and returns its parsed JSON body (or text). Throws only on network failure. */
  callTool(name: string, args: Record<string, unknown>): Promise<unknown>;
  /** Calls the REST API. Throws only on network failure. */
  rest(method: "GET" | "POST" | "PATCH" | "DELETE", path: string, body?: unknown): Promise<{ status: number; body: unknown }>;
}

export type MekoError = { code: string; detail?: string; status?: number };
export type Result<T> = { ok: true; value: T } | { ok: false; error: MekoError };

export const AGENTS = {
  finder: "unsay_finder",
  remover: "unsay_remover",
  checker: "unsay_checker",
} as const;

export type Memory = {
  id: string;
  data: string;
  agent_id?: string | null;
  metadata?: Record<string, unknown> | null;
  created_at?: string;
  updated_at?: string;
  conversation_id?: string | null;
};

export type MemoryPage = { rows: Memory[]; total: number | null; total_pages: number; page: number; page_size: number };

export type PromotedMemory = { id: string; data: string; agent_id?: string | null; promoted_to_kb_at?: string };

export type ConversationSummary = {
  id: string;
  agent_id: string;
  title?: string | null;
  first_message?: string | null;
  messages?: number;
  started_at?: string;
  last_activity_at?: string;
};

export type ConversationPage = { conversations: ConversationSummary[]; has_more: boolean; limit: number; offset: number };

export type Message = {
  message_id: string;
  conversation_id?: string;
  input: string;
  output: string;
  reasoning?: string | null;
  plan?: string[] | null;
  metadata?: unknown;
  created_at?: string;
};

export type Conversation = {
  id: string;
  agent_id: string;
  title?: string | null;
  metadata?: unknown;
  message_count?: number;
  messages: Message[];
};

export type SaveReply = {
  status: string;
  message_id: string;
  conversation_id: string;
  conversation_search_skipped?: string;
};

export type Datapack = {
  datapack_id: string;
  datapack_name: string;
  grant?: string;
  description?: string;
  conversation_search_opt_out?: boolean;
  memory_count?: number;
};

/** context_search returns labelled buckets; the exact shape varies, so it is kept raw. */
export type ContextSearchReply = Record<string, unknown>;

export const SEARCH_TOOLS = new Set(["context_search", "memory_search", "knowledgebase_search"]);
export const TURN_TOOLS = new Set(["conversation_add_message"]);
