// Postgres, when DATABASE_URL is set. Survives restarts and can be shared by more than one server.
//
// The demo reservation is one SQL statement: an UPDATE of the single budget row whose WHERE
// clause is the rule (allowance minus used minus reserved minus this run's cost stays at or above
// the floor), chained to the INSERT of the reservation. Concurrent UPDATEs of one row run one at
// a time, and Postgres re-checks the WHERE clause against the row as the previous one left it, so
// two servers cannot both take the last room.
import pg from "pg";
import type { JobState, SignedReceipt } from "@unsay/core";
import type { Allowance, AppStore, Cost, Floor, Usage } from "./types.ts";
import { RESERVATION_MINUTES } from "./types.ts";

const SEARCH_TOOLS = ["context_search", "memory_search"];
const KB_TOOLS = ["knowledgebase_search"];
const TURN_TOOLS = ["conversation_add_message"];

export const TABLES = ["unsay_jobs", "unsay_receipts", "unsay_values", "unsay_demo_budget", "unsay_demo_tally", "unsay_demo_reservations"] as const;

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS unsay_jobs (
  id text PRIMARY KEY, state jsonb, page jsonb, session_hash text, updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS unsay_receipts (
  id text PRIMARY KEY, body jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS unsay_values (
  key text PRIMARY KEY, value jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS unsay_demo_budget (
  id int PRIMARY KEY CHECK (id = 1), since timestamptz NOT NULL DEFAULT now(),
  used_searches int NOT NULL DEFAULT 0, used_kb int NOT NULL DEFAULT 0, used_turns int NOT NULL DEFAULT 0,
  res_searches int NOT NULL DEFAULT 0, res_kb int NOT NULL DEFAULT 0, res_turns int NOT NULL DEFAULT 0);
INSERT INTO unsay_demo_budget (id) VALUES (1) ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS unsay_demo_tally (tool text PRIMARY KEY, n int NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS unsay_demo_reservations (
  run_id text PRIMARY KEY, searches int NOT NULL, kb int NOT NULL, turns int NOT NULL, expires_at timestamptz NOT NULL);
`;

/** The reservation, as one statement. $1 run, $2-$4 cost, $5-$7 allowance, $8 search floor, $9 turn floor. */
export const RESERVE_SQL = `
WITH b AS (
  UPDATE unsay_demo_budget
     SET res_searches = res_searches + $2, res_kb = res_kb + $3, res_turns = res_turns + $4
   WHERE id = 1
     AND $5::int - used_searches - res_searches - $2::int >= $8::int
     AND $6::int - used_kb       - res_kb       - $3::int >= $8::int
     AND $7::int - used_turns    - res_turns    - $4::int >= $9::int
  RETURNING 1)
INSERT INTO unsay_demo_reservations (run_id, searches, kb, turns, expires_at)
SELECT $1, $2, $3, $4, now() + make_interval(mins => ${RESERVATION_MINUTES}) FROM b
RETURNING run_id`;

/** Ends one run's reservation and every expired one, and gives their cost back, in one statement. */
const RELEASE_SQL = `
WITH gone AS (
  DELETE FROM unsay_demo_reservations WHERE run_id = $1 OR expires_at < now() RETURNING searches, kb, turns)
UPDATE unsay_demo_budget
   SET res_searches = res_searches - (SELECT coalesce(sum(searches), 0) FROM gone),
       res_kb       = res_kb       - (SELECT coalesce(sum(kb), 0) FROM gone),
       res_turns    = res_turns    - (SELECT coalesce(sum(turns), 0) FROM gone)
 WHERE id = 1`;

const ADD_USAGE_SQL = `
WITH t AS (
  INSERT INTO unsay_demo_tally (tool, n) SELECT * FROM unnest($1::text[], $2::int[])
  ON CONFLICT (tool) DO UPDATE SET n = unsay_demo_tally.n + EXCLUDED.n)
UPDATE unsay_demo_budget SET used_searches = used_searches + $3, used_kb = used_kb + $4, used_turns = used_turns + $5 WHERE id = 1`;

export class PgStore implements AppStore {
  readonly kind = "postgres" as const;
  readonly pool: pg.Pool;
  readonly #schema: string | null;
  readonly #cache = new Map<string, string>();
  #queue: Promise<void> = Promise.resolve();
  #error: unknown = null;
  #ready: Promise<void> | null = null;

  /** schema: tests use their own schema, made and dropped by the test. */
  constructor(url: string, opts: { schema?: string; max?: number } = {}) {
    this.#schema = opts.schema ?? null;
    this.pool = new pg.Pool({ connectionString: url, max: opts.max ?? 5 });
    if (this.#schema) {
      const schema = this.#schema;
      if (!/^[a-z_][a-z0-9_]{0,40}$/.test(schema)) throw new Error("bad schema name");
      this.pool.on("connect", (c) => { void c.query(`SET search_path TO ${schema}`); });
    }
  }

  init(): Promise<void> {
    return (this.#ready ??= (async () => {
      const c = await this.pool.connect();
      try {
        if (this.#schema) await c.query(`SET search_path TO ${this.#schema}`);
        await c.query("SELECT pg_advisory_lock(727274)"); // one server at a time creates tables
        try { await c.query(SCHEMA_SQL); } finally { await c.query("SELECT pg_advisory_unlock(727274)"); }
        const open = await c.query<{ id: string; state: JobState }>("SELECT id, state FROM unsay_jobs WHERE state IS NOT NULL AND state->>'finishedAt' IS NULL");
        for (const r of open.rows) this.#cache.set(r.id, JSON.stringify(r.state));
      } finally { c.release(); }
    })());
  }

  #enqueue(fn: () => Promise<unknown>) {
    this.#queue = this.#queue.then(() => fn().then(() => undefined)).catch((e) => { this.#error = e; });
  }

  readonly jobs = {
    load: (id: string): JobState | null => {
      const c = this.#cache.get(id);
      return c ? (JSON.parse(c) as JobState) : null;
    },
    save: (state: JobState): void => {
      const text = JSON.stringify(state);
      this.#cache.set(state.id, text);
      this.#enqueue(() => this.pool.query(
        "INSERT INTO unsay_jobs (id, state) VALUES ($1, $2) ON CONFLICT (id) DO UPDATE SET state = EXCLUDED.state, updated_at = now()",
        [state.id, text]));
    },
    flush: async (): Promise<void> => {
      await this.#queue;
      if (this.#error) { const e = this.#error; this.#error = null; throw e; }
    },
  };

  async saveJobPage(id: string, sessionHash: string, page: unknown) {
    await this.pool.query(
      "INSERT INTO unsay_jobs (id, page, session_hash) VALUES ($1, $2, $3) ON CONFLICT (id) DO UPDATE SET page = EXCLUDED.page, session_hash = EXCLUDED.session_hash, updated_at = now()",
      [id, JSON.stringify(page), sessionHash]);
  }
  async loadJobPage(id: string) {
    const r = await this.pool.query<{ page: unknown; session_hash: string }>("SELECT page, session_hash FROM unsay_jobs WHERE id = $1 AND page IS NOT NULL", [id]);
    return r.rows[0] ? { sessionHash: r.rows[0].session_hash, page: r.rows[0].page } : null;
  }
  async saveReceipt(id: string, receipt: SignedReceipt) {
    await this.pool.query("INSERT INTO unsay_receipts (id, body) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING", [id, JSON.stringify(receipt)]);
  }
  async loadReceipt(id: string) {
    const r = await this.pool.query<{ body: SignedReceipt }>("SELECT body FROM unsay_receipts WHERE id = $1", [id]);
    return r.rows[0]?.body ?? null;
  }

  async addUsage(calls: Record<string, number>) {
    const tools = Object.keys(calls).filter((k) => calls[k]);
    if (!tools.length) return;
    const sum = (ts: string[]) => ts.reduce((n, t) => n + (calls[t] ?? 0), 0);
    await this.pool.query(ADD_USAGE_SQL, [tools, tools.map((t) => calls[t]), sum(SEARCH_TOOLS), sum(KB_TOOLS), sum(TURN_TOOLS)]);
  }
  async usage(): Promise<Usage> {
    const [b, t] = await Promise.all([
      this.pool.query<{ since: Date }>("SELECT since FROM unsay_demo_budget WHERE id = 1"),
      this.pool.query<{ tool: string; n: number }>("SELECT tool, n FROM unsay_demo_tally"),
    ]);
    return { since: (b.rows[0]?.since ?? new Date()).toISOString(), calls: Object.fromEntries(t.rows.map((r) => [r.tool, r.n])) };
  }

  async reserve(runId: string, cost: Cost, allowance: Allowance, floor: Floor): Promise<boolean> {
    const r = await this.pool.query(RESERVE_SQL, [runId, cost.searches, cost.kbSearches, cost.turns, allowance.searches, allowance.kbSearches, allowance.turns, floor.searches, floor.turns]);
    return r.rowCount === 1;
  }
  async release(runId: string) { await this.pool.query(RELEASE_SQL, [runId]); }
  async reserved(): Promise<Cost> {
    const r = await this.pool.query<{ s: number; k: number; t: number }>(
      "SELECT coalesce(sum(searches),0)::int s, coalesce(sum(kb),0)::int k, coalesce(sum(turns),0)::int t FROM unsay_demo_reservations WHERE expires_at > now()");
    return { searches: r.rows[0]!.s, kbSearches: r.rows[0]!.k, turns: r.rows[0]!.t };
  }

  async getValue<T>(key: string, fallback: T): Promise<T> {
    const r = await this.pool.query<{ value: T }>("SELECT value FROM unsay_values WHERE key = $1", [key]);
    return r.rows[0] ? r.rows[0].value : fallback;
  }
  async putValue(key: string, value: unknown) {
    await this.pool.query("INSERT INTO unsay_values (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()", [key, JSON.stringify(value)]);
  }

  async dumpAll(): Promise<string> {
    const out: string[] = [];
    for (const t of TABLES) out.push(JSON.stringify((await this.pool.query(`SELECT * FROM ${t}`)).rows));
    return out.join("\n");
  }
  async close() { await this.jobs.flush().catch(() => undefined); await this.pool.end(); }
}
