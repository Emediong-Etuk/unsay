// Postgres, when DATABASE_URL is set. Survives restarts and can be shared by more than one server.
//
// The demo reservation is one SQL statement: an UPDATE of the single budget row whose WHERE
// clause is the rule (allowance minus used minus reserved minus this run's cost stays at or above
// the floor), chained to the INSERT of the reservation. Concurrent UPDATEs of one row run one at
// a time, and Postgres re-checks the WHERE clause against the row as the previous one left it, so
// two servers cannot both take the last room.
import pg from "pg";
import type { JobState, SignedReceipt } from "@unsay/core";
import type { Allowance, AllowanceReading, AppStore, Cost, Floor, Source, Usage } from "./types.ts";
import { RESERVATION_MINUTES, costOf, leftOf } from "./types.ts";

export const TABLES = [
  "unsay_jobs", "unsay_receipts", "unsay_values", "unsay_demo_budget", "unsay_demo_tally", "unsay_demo_reservations",
  "unsay_usage_log", "unsay_allowance_readings",
] as const;
/** A table name standing alone (not part of a longer name such as an index's). */
const TABLE_NAME = new RegExp(`(?<![\\w.])(${TABLES.join("|")})(?!\\w)`, "g");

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
ALTER TABLE unsay_demo_budget
  ADD COLUMN IF NOT EXISTS allow_searches int, ADD COLUMN IF NOT EXISTS allow_kb int, ADD COLUMN IF NOT EXISTS allow_turns int,
  ADD COLUMN IF NOT EXISTS allow_read_at timestamptz, ADD COLUMN IF NOT EXISTS allow_set_at timestamptz;
CREATE TABLE IF NOT EXISTS unsay_usage_log (
  id bigserial PRIMARY KEY, at timestamptz NOT NULL DEFAULT now(), source text NOT NULL, calls jsonb NOT NULL);
CREATE INDEX IF NOT EXISTS unsay_usage_log_at ON unsay_usage_log (at);
CREATE TABLE IF NOT EXISTS unsay_allowance_readings (
  id bigserial PRIMARY KEY, read_at timestamptz NOT NULL, set_at timestamptz NOT NULL DEFAULT now(),
  searches int NOT NULL, kb int NOT NULL, turns int NOT NULL, used_since_read jsonb NOT NULL);
`;

/**
 * The reservation, as one statement. $1 run, $2-$4 cost, $5-$7 fallback allowance (used only when
 * no portal reading is stored; null when there is none), $8 search floor, $9 turn floor. With no
 * reading and no fallback the comparison is null, so nothing is reserved.
 */
export const RESERVE_SQL = `
WITH b AS (
  UPDATE unsay_demo_budget
     SET res_searches = res_searches + $2, res_kb = res_kb + $3, res_turns = res_turns + $4
   WHERE id = 1
     AND coalesce(allow_searches, $5::int) - used_searches - res_searches - $2::int >= $8::int
     AND coalesce(allow_kb, $6::int)       - used_kb       - res_kb       - $3::int >= $8::int
     AND coalesce(allow_turns, $7::int)    - used_turns    - res_turns    - $4::int >= $9::int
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

/**
 * One statement: the log row, the tally by tool, and the totals the reservation compares. The log
 * time ($8) is the caller's clock, like --read-at in set-allowance, so both come from synced
 * machine clocks and not one from the database server's.
 */
const ADD_USAGE_SQL = `
WITH l AS (
  INSERT INTO unsay_usage_log (at, source, calls) VALUES ($8, $6, $7::jsonb)),
t AS (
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

  /** schema: tests use their own. exitOnIdle: for scripts, so an idle pool does not keep the process alive. */
  constructor(url: string, opts: { schema?: string; max?: number; exitOnIdle?: boolean } = {}) {
    this.#schema = opts.schema ?? null;
    this.pool = new pg.Pool({ connectionString: url, max: opts.max ?? 5, ...(opts.exitOnIdle ? { allowExitOnIdle: true, idleTimeoutMillis: 1000 } : {}) });
    // An idle connection that drops must not crash the process (pg would throw it as unhandled).
    this.pool.on("error", () => undefined);
    if (this.#schema) {
      const schema = this.#schema;
      if (!/^[a-z_][a-z0-9_]{0,40}$/.test(schema)) throw new Error("bad schema name");
      // Tests only (production uses the default schema). Every table name in the SQL text is
      // qualified with the schema, on the client side, so no per-connection state (SET search_path)
      // is needed: that works through a pooler in transaction mode as well as on a direct address.
      const qualify = (sql: unknown) => (typeof sql === "string" ? sql.replace(TABLE_NAME, (t) => `${schema}.${t}`) : sql);
      this.pool.on("connect", (c) => {
        const q = c.query.bind(c) as (...a: unknown[]) => unknown;
        (c as unknown as { query: (...a: unknown[]) => unknown }).query = (text: unknown, ...rest: unknown[]) => q(qualify(text), ...rest);
      });
    }
  }

  init(): Promise<void> {
    return (this.#ready ??= (async () => {
      const c = await this.pool.connect();
      try {
        // One server at a time creates tables. A transaction-scoped lock, held until COMMIT or
        // ROLLBACK, so it works through a pooler in transaction mode as well as on a direct address
        // (a session lock and its unlock could land on different server connections there).
        await c.query("BEGIN");
        try {
          await c.query("SELECT pg_advisory_xact_lock(727274)");
          await c.query(SCHEMA_SQL);
          await c.query("COMMIT");
        } catch (e) { await c.query("ROLLBACK").catch(() => undefined); throw e; }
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

  async addUsage(calls: Record<string, number>, source: Source = "demo") {
    const tools = Object.keys(calls).filter((k) => calls[k]);
    if (!tools.length) return;
    const c = costOf(calls);
    const kept = Object.fromEntries(tools.map((t) => [t, calls[t]]));
    await this.pool.query(ADD_USAGE_SQL, [tools, tools.map((t) => calls[t]), c.searches, c.kbSearches, c.turns, source, JSON.stringify(kept), new Date()]);
  }

  async allowance(): Promise<AllowanceReading | null> {
    const r = await this.pool.query<{ s: number | null; k: number | null; t: number | null; read_at: Date | null; set_at: Date | null }>(
      "SELECT allow_searches s, allow_kb k, allow_turns t, allow_read_at read_at, allow_set_at set_at FROM unsay_demo_budget WHERE id = 1");
    const x = r.rows[0];
    if (!x || x.s === null || x.k === null || x.t === null || !x.read_at) return null;
    return { searches: x.s, kbSearches: x.k, turns: x.t, readAt: x.read_at.toISOString(), setAt: (x.set_at ?? x.read_at).toISOString() };
  }

  async setAllowance(a: Allowance, readAt: Date): Promise<{ used: Cost; left: Cost }> {
    const c = await this.pool.connect();
    try {
      await c.query("BEGIN");
      // Locks the budget row: an addUsage running now waits, and is then counted once, after this.
      await c.query("SELECT 1 FROM unsay_demo_budget WHERE id = 1 FOR UPDATE");
      const rows = (await c.query<{ tool: string; n: string }>(
        "SELECT e.key tool, sum(e.value::int)::text n FROM unsay_usage_log l, jsonb_each_text(l.calls) e WHERE l.at >= $1 GROUP BY e.key", [readAt])).rows;
      const calls = Object.fromEntries(rows.map((r) => [r.tool, Number(r.n)]));
      const used = costOf(calls);
      await c.query("DELETE FROM unsay_demo_tally");
      if (rows.length) await c.query("INSERT INTO unsay_demo_tally (tool, n) SELECT * FROM unnest($1::text[], $2::int[])", [rows.map((r) => r.tool), rows.map((r) => Number(r.n))]);
      await c.query(
        `UPDATE unsay_demo_budget SET allow_searches = $1, allow_kb = $2, allow_turns = $3, allow_read_at = $4, allow_set_at = now(),
           since = $4, used_searches = $5, used_kb = $6, used_turns = $7 WHERE id = 1`,
        [a.searches, a.kbSearches, a.turns, readAt, used.searches, used.kbSearches, used.turns]);
      await c.query("INSERT INTO unsay_allowance_readings (read_at, searches, kb, turns, used_since_read) VALUES ($1, $2, $3, $4, $5)",
        [readAt, a.searches, a.kbSearches, a.turns, JSON.stringify(calls)]);
      await c.query("COMMIT");
      return { used, left: leftOf(a, used) };
    } catch (e) {
      await c.query("ROLLBACK").catch(() => undefined);
      throw e;
    } finally { c.release(); }
  }
  async usage(): Promise<Usage> {
    const [b, t] = await Promise.all([
      this.pool.query<{ since: Date }>("SELECT since FROM unsay_demo_budget WHERE id = 1"),
      this.pool.query<{ tool: string; n: number }>("SELECT tool, n FROM unsay_demo_tally"),
    ]);
    return { since: (b.rows[0]?.since ?? new Date()).toISOString(), calls: Object.fromEntries(t.rows.map((r) => [r.tool, r.n])) };
  }

  async reserve(runId: string, cost: Cost, fallback: Allowance | null, floor: Floor): Promise<boolean> {
    const r = await this.pool.query(RESERVE_SQL, [runId, cost.searches, cost.kbSearches, cost.turns, fallback?.searches ?? null, fallback?.kbSearches ?? null, fallback?.turns ?? null, floor.searches, floor.turns]);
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
