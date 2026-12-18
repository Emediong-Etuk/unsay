// Transport to live Meko Cloud: MCP over streamable HTTP, plus REST.
// The key is added only when given (in a web session the proxy adds it). It is never logged.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { MekoTransport } from "./types.ts";

export const MCP_URL = "https://mcp.mekodata.ai/mcp";
export const REST_URL = "https://api.mekodata.ai/api/v1";
const USER_AGENT = "unsay/0.1";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const isNetwork = (e: unknown) =>
  e instanceof Error && (e.message.includes("fetch failed") || ["ENOTFOUND", "EAI_AGAIN", "ECONNRESET", "ETIMEDOUT", "UND_ERR_CONNECT_TIMEOUT"].includes(String((e as { cause?: { code?: string } }).cause?.code)));

export type McpOptions = { apiKey?: string; accessToken?: string; retries?: number; backoffMs?: number };

export class McpTransport implements MekoTransport {
  #client: Client | null = null;
  readonly #headers: Record<string, string>;
  readonly #retries: number;
  readonly #backoffMs: number;

  constructor(opts: McpOptions = {}) {
    this.#headers = { "User-Agent": USER_AGENT };
    const token = opts.accessToken ?? opts.apiKey;
    if (token) this.#headers["Authorization"] = `Bearer ${token}`;
    this.#retries = opts.retries ?? 10;
    this.#backoffMs = opts.backoffMs ?? 5000;
  }

  async #retry<T>(fn: () => Promise<T>): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await fn();
      } catch (e) {
        if (!isNetwork(e) || attempt >= this.#retries) throw e;
        await sleep(Math.min(30_000, this.#backoffMs * attempt));
      }
    }
  }

  async #connect(): Promise<Client> {
    if (this.#client) return this.#client;
    this.#client = await this.#retry(async () => {
      const client = new Client({ name: "unsay", version: "0.1.0" });
      await client.connect(new StreamableHTTPClientTransport(new URL(MCP_URL), { requestInit: { headers: this.#headers } }));
      return client;
    });
    return this.#client;
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<unknown> {
    const clean = Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined));
    const client = await this.#connect();
    const res = await this.#retry(() => client.callTool({ name, arguments: clean }));
    const content = (res.content ?? []) as { type: string; text?: string }[];
    const text = content.filter((c) => c.type === "text").map((c) => c.text ?? "").join("\n");
    let body: unknown = text;
    try {
      body = JSON.parse(text);
    } catch {
      /* plain text */
    }
    return res.isError ? { __isError: true, body } : body;
  }

  async rest(method: "GET" | "POST" | "PATCH" | "DELETE", path: string, body?: unknown): Promise<{ status: number; body: unknown }> {
    return this.#retry(async () => {
      const headers: Record<string, string> = { ...this.#headers, Accept: "application/json" };
      if (body !== undefined) headers["Content-Type"] = "application/json";
      const res = await fetch(REST_URL + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
      const text = await res.text();
      let parsed: unknown = text;
      try {
        parsed = JSON.parse(text);
      } catch {
        /* plain text */
      }
      return { status: res.status, body: parsed };
    });
  }

  async close(): Promise<void> {
    await this.#client?.close().catch(() => {});
    this.#client = null;
  }
}
