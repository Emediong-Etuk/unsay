// Minimal Meko MCP client for Phase 0B scripts.
// The API key is read from .env (or the environment) and is never printed or logged.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { randomBytes } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { countOnProduction, closeProductionCount, productionUrl } from "../../apps/web/lib/store/count.ts";

/** MEKO_API_KEY is the hackathon account: its calls go into the one production tally too. */
const HACKATHON_KEY = "MEKO_API_KEY";

export const MCP_URL = "https://mcp.mekodata.ai/mcp";

export function loadEnv(): void {
  if (existsSync(".env")) process.loadEnvFile(".env");
}

export function freshId(): string {
  return randomBytes(16).toString("hex");
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export type Limits = { context_search: number; turns: number };

export class Usage {
  path: string;
  limits: Limits;
  data: { by_tool: Record<string, number>; log: { at: string; tool: string; label: string }[] };

  constructor(path: string, limits: Limits) {
    this.path = path;
    this.limits = limits;
    this.data = { by_tool: {}, log: [] };
    this.reload();
  }

  // More than one script may run at once: always read the latest file, and
  // write through a temporary file + rename so a reader never sees half a file.
  reload(): void {
    for (let i = 0; i < 20; i++) {
      if (!existsSync(this.path)) return;
      try {
        this.data = JSON.parse(readFileSync(this.path, "utf8"));
        return;
      } catch {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
      }
    }
    throw new Error("usage.json could not be read");
  }

  write(): void {
    mkdirSync(dirname(this.path), { recursive: true });
    const tmp = `${this.path}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.data, null, 2));
    for (let i = 0; ; i++) {
      try {
        renameSync(tmp, this.path);
        return;
      } catch (e) {
        if (i >= 20) throw e;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
      }
    }
  }

  check(tool: string): void {
    this.reload();
    const searches = this.data.by_tool["context_search"] ?? 0;
    const turns = this.data.by_tool["conversation_add_message"] ?? 0;
    if (tool === "context_search" && searches >= this.limits.context_search) {
      throw new Error(`SPEND_LIMIT: ${searches} context_search calls used (limit ${this.limits.context_search}). Stop and ask.`);
    }
    if (tool === "conversation_add_message" && turns >= this.limits.turns) {
      throw new Error(`SPEND_LIMIT: ${turns} turns used (limit ${this.limits.turns}). Stop and ask.`);
    }
  }

  record(tool: string, label: string): void {
    this.reload();
    this.data.by_tool[tool] = (this.data.by_tool[tool] ?? 0) + 1;
    this.data.log.push({ at: new Date().toISOString(), tool, label });
    this.write();
  }
}

export class Meko {
  client: Client;
  usage: Usage;
  guardWords: string[] = [];

  keyVar: string;

  constructor(client: Client, usage: Usage, keyVar: string) {
    this.client = client;
    this.usage = usage;
    this.keyVar = keyVar;
  }

  static async open(keyVar: string): Promise<Client> {
    const key = process.env[keyVar];
    const headers: Record<string, string> = { "User-Agent": "unsay-phase0b/0.1" };
    if (key) headers["Authorization"] = `Bearer ${key}`;
    else if (process.env.CLAUDE_CODE_REMOTE !== "true") {
      throw new Error(`${keyVar} is not set. Add it to .env and run again.`);
    }
    for (let attempt = 1; ; attempt++) {
      const transport = new StreamableHTTPClientTransport(new URL(MCP_URL), {
        requestInit: { headers },
      });
      const client = new Client({ name: "unsay-phase0b", version: "0.1.0" });
      try {
        await client.connect(transport);
        return client;
      } catch (e: any) {
        if (attempt >= 10 || !String(e?.message).includes("fetch failed")) throw e;
        console.error(`network error while connecting (${e?.cause?.code ?? e?.message}), retry ${attempt}`);
        await sleep(Math.min(30000, 5000 * attempt));
      }
    }
  }

  static async connect(usage: Usage, keyVar = "MEKO_API_KEY"): Promise<Meko> {
    // A call with the hackathon account that the production tally cannot count would let the
    // judges' floor be undercut, so such a script stops before its first call.
    if (keyVar === HACKATHON_KEY && !productionUrl()) {
      throw new Error("This script uses the hackathon account, but there is no production database to count its calls in (.env.live). Nothing was called.");
    }
    return new Meko(await Meko.open(keyVar), usage, keyVar);
  }

  // Drop the current connection at once and open a new one.
  async reconnect(): Promise<void> {
    await this.client.close().catch(() => {});
    this.client = await Meko.open(this.keyVar);
  }

  // Raw call. Returns parsed JSON when the tool returns JSON text, else the text.
  async call(tool: string, args: Record<string, unknown>, label = ""): Promise<any> {
    // Searches must never carry the words being taken back.
    if (tool.includes("search")) {
      const body = JSON.stringify(args).toLowerCase();
      for (const w of this.guardWords) {
        if (w && body.includes(w.toLowerCase())) throw new Error(`GUARD: blocked ${tool} that contained the words`);
      }
    }
    this.usage.check(tool);
    let res: any;
    // Retry network failures (seen: intermittent DNS ENOTFOUND). Our writes are idempotent:
    // saves use a fixed seed, deletes are by ID. Every attempt is counted in usage.
    for (let attempt = 1; ; attempt++) {
      try {
        res = await this.client.callTool({ name: tool, arguments: args });
        break;
      } catch (e: any) {
        const network = String(e?.message).includes("fetch failed") || ["ENOTFOUND", "EAI_AGAIN", "ECONNRESET", "ETIMEDOUT"].includes(e?.cause?.code);
        if (!network || attempt >= 10) throw e;
        console.error(`network error on ${tool} (${e?.cause?.code ?? e?.message}), retry ${attempt}`);
        await sleep(Math.min(30000, 5000 * attempt));
      } finally {
        this.usage.record(tool, label);
        if (this.keyVar === HACKATHON_KEY) await countOnProduction({ [tool]: 1 }, "script");
      }
    }
    const text = (res.content ?? [])
      .filter((c: any) => c.type === "text")
      .map((c: any) => c.text)
      .join("\n");
    let parsed: any = text;
    try {
      parsed = JSON.parse(text);
    } catch {
      /* keep text */
    }
    if (res.structuredContent && typeof parsed === "string") parsed = res.structuredContent;
    return res.isError ? { __isError: true, body: parsed } : parsed;
  }

  async close(): Promise<void> {
    await this.client.close();
    await closeProductionCount();
  }
}

export const REST_URL = "https://api.mekodata.ai/api/v1";

// REST call. Adds Authorization only when the key is set. Never logs the key.
// Returns { status, body }. Retries network failures.
export async function rest(method: string, path: string, usage: Usage, label: string, keyVar = "MEKO_API_KEY") {
  const headers: Record<string, string> = { "User-Agent": "unsay-phase0b/0.1", Accept: "application/json" };
  const key = process.env[keyVar];
  if (key) headers["Authorization"] = `Bearer ${key}`;
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(REST_URL + path, { method, headers });
      usage.record(`REST ${method} ${path.split("?")[0].replace(/[0-9a-f-]{36}/g, "{id}")}`, label);
      const text = await res.text();
      let body: unknown = text;
      try { body = JSON.parse(text); } catch { /* keep text */ }
      return { status: res.status, body };
    } catch (e: any) {
      if (attempt >= 10 || !String(e?.message).includes("fetch failed")) throw e;
      console.error(`network error on REST ${method} (${e?.cause?.code ?? e?.message}), retry ${attempt}`);
      await sleep(Math.min(30000, 5000 * attempt));
    }
  }
}
