// The site's store. File-store tests always run. Postgres tests run only when
// DATABASE_URL_TEST is set, in the environment or in the repo's .env file (only that line is read).
// It must be a database the tests may write to; each run makes its own schema and drops it.
import { test, describe, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { parseEnv } from "node:util";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import pg from "pg";
import { FileStore } from "../lib/store/files.ts";
import { PgStore, TABLES } from "../lib/store/postgres.ts";
import type { AppStore } from "../lib/store/types.ts";
import { FLOOR, RUN_COST } from "../lib/demo-budget.ts";
import { ensureClient, forgetClientCache } from "../lib/oauth.ts";

const WORDS = "4471-KX";
/** Room for exactly 3 runs above the floor. */
const ROOM3 = { searches: FLOOR.searches + 3 * RUN_COST.searches, kbSearches: FLOOR.searches + 3 * RUN_COST.kbSearches, turns: FLOOR.turns + 3 * RUN_COST.turns };
const state = (id: string) => ({ id, kind: "quick" as const, datapackId: "dp", approved: ["memory:m1"], approvedHash: "h", createdAt: "2026-12-22T00:00:00Z", steps: {}, data: {} });

/** The same checks for both backings. `fresh` opens a new store on the same data, like a restart or a second server. */
function shared(name: string, open: () => Promise<{ make: () => Promise<AppStore>; done: () => Promise<void> }>) {
  describe(name, () => {
    test("everything survives a restart", async () => {
      const { make, done } = await open();
      try {
        const a = await make();
        a.jobs.save(state("job1"));
        await a.jobs.flush();
        await a.saveJobPage("job1", "sess", { state: "done", copies: [{ preview: "the side door code is [hidden]" }] });
        await a.saveReceipt("r".repeat(24), { receipt: { result: "gone" }, signature: "s", keyId: "k" } as never);
        await a.addUsage({ memory_search: 2, conversation_add_message: 1 });
        await a.putValue("demo-pool", [{ id: "f1" }]);
        assert.equal(await a.reserve("run1", RUN_COST, ROOM3, FLOOR), true);
        await a.close();
        const b = await make();
        assert.equal(b.jobs.load("job1")?.approved[0], "memory:m1");
        assert.equal(((await b.loadJobPage("job1"))?.page as { state: string }).state, "done");
        assert.equal(((await b.loadReceipt("r".repeat(24))) as unknown as { receipt: { result: string } }).receipt.result, "gone");
        assert.equal((await b.usage()).calls["memory_search"], 2);
        assert.deepEqual(await b.getValue("demo-pool", []), [{ id: "f1" }]);
        assert.equal((await b.reserved()).searches, RUN_COST.searches, "the reservation survived the restart");
        await b.release("run1");
        assert.equal((await b.reserved()).searches, 0);
        await b.close();
      } finally { await done(); }
    });

    test("25 runs reserving at once, split over two servers: exactly 3 fit above the floor", async () => {
      const { make, done } = await open();
      try {
        const [s1, s2] = [await make(), await make()];
        const got = await Promise.all(Array.from({ length: 25 }, (_, k) => (k % 2 ? s1 : s2).reserve(`run${k}`, RUN_COST, ROOM3, FLOOR)));
        assert.equal(got.filter(Boolean).length, 3);
        const r = await s1.reserved();
        assert.ok(ROOM3.searches - r.searches >= FLOOR.searches && ROOM3.turns - r.turns >= FLOOR.turns, "the floor holds");
        // Spending counts too: after one run's calls are recorded and its reservation ends, there is room for exactly one more.
        const first = got.findIndex(Boolean);
        await s1.addUsage({ memory_search: RUN_COST.searches, knowledgebase_search: RUN_COST.kbSearches, conversation_add_message: RUN_COST.turns });
        await s2.release(`run${first}`);
        assert.equal(await s2.reserve("late1", RUN_COST, ROOM3, FLOOR), false, "the spent run still counts");
        await Promise.all([s1.close(), s2.close()]);
      } finally { await done(); }
    });

    test("set-allowance: the tally counts from the moment the portal was read, even calls made before the reading was stored", async () => {
      const { make, done } = await open();
      try {
        const s = await make();
        await s.addUsage({ memory_search: 50, conversation_add_message: 20 }, "demo"); // before the portal was read: in the portal's number already
        await new Promise((r) => setTimeout(r, 30));
        const readAt = new Date();
        await new Promise((r) => setTimeout(r, 30));
        await s.addUsage({ memory_search: 4, knowledgebase_search: 1, conversation_add_message: 2 }, "recheck"); // after reading, before set-allowance
        await s.addUsage({ context_search: 3 }, "script");
        const r = await s.setAllowance({ searches: 900, kbSearches: 950, turns: 800 }, readAt);
        assert.deepEqual(r.used, { searches: 7, kbSearches: 1, turns: 2 }, "only the calls after the reading count");
        assert.deepEqual(r.left, { searches: 893, kbSearches: 949, turns: 798 });
        const u = await s.usage();
        assert.equal(Date.parse(u.since), readAt.getTime(), "the tally starts at the reading");
        assert.equal(u.calls["memory_search"], 4);
        await s.addUsage({ memory_search: 1 }, "site-job");
        assert.equal((await s.usage()).calls["memory_search"], 5, "and keeps counting after it");
        const a = await s.allowance();
        assert.equal(a?.searches, 900);
        assert.equal(Date.parse(a!.readAt), readAt.getTime());
        const dump = await s.dumpAll();
        for (const src of ["demo", "recheck", "script", "site-job"]) assert.ok(dump.includes(src), `the usage log names ${src}`);
        await s.close();
        // It survives a restart.
        const s2 = await make();
        assert.equal((await s2.allowance())?.turns, 800);
        await s2.close();
      } finally { await done(); }
    });

    test("the reservation uses the stored reading before the env fallback, and with neither reserves nothing", async () => {
      const { make, done } = await open();
      try {
        const s = await make();
        assert.equal(await s.reserve("none", RUN_COST, null, FLOOR), false, "no reading, no fallback: refused");
        const huge = { searches: 99999, kbSearches: 99999, turns: 99999 };
        await s.setAllowance(ROOM3, new Date());
        const got = await Promise.all(Array.from({ length: 10 }, (_, k) => s.reserve(`r${k}`, RUN_COST, huge, FLOOR)));
        assert.equal(got.filter(Boolean).length, 3, "the stored reading (room for 3) wins over a larger fallback");
        await s.close();
      } finally { await done(); }
    });

    test("calls that arrive while set-allowance runs are each counted exactly once", async () => {
      const { make, done } = await open();
      try {
        const [s1, s2] = [await make(), await make()];
        const readAt = new Date(Date.now() - 1000);
        await Promise.all([
          ...Array.from({ length: 20 }, (_, k) => (k % 2 ? s1 : s2).addUsage({ memory_search: 1 }, "demo")),
          s1.setAllowance({ searches: 900, kbSearches: 900, turns: 900 }, readAt),
        ]);
        assert.equal((await s2.usage()).calls["memory_search"], 20);
        assert.equal(await s2.reserve("x", { searches: 900 - 20 - FLOOR.searches, kbSearches: 0, turns: 0 }, null, FLOOR), true, "exactly 20 are held against the reading");
        await Promise.all([s1.close(), s2.close()]);
      } finally { await done(); }
    });

    test("a reading replaces the last one, and the tally restarts from it", async () => {
      const { make, done } = await open();
      try {
        const s = await make();
        await s.setAllowance({ searches: 500, kbSearches: 500, turns: 500 }, new Date(Date.now() - 60_000));
        await s.addUsage({ memory_search: 9 }, "demo");
        await new Promise((r) => setTimeout(r, 30));
        const r = await s.setAllowance({ searches: 480, kbSearches: 500, turns: 499 }, new Date());
        assert.deepEqual(r.used, { searches: 0, kbSearches: 0, turns: 0 }, "the 9 searches are in the new reading already");
        assert.equal((await s.allowance())?.searches, 480);
        await s.close();
      } finally { await done(); }
    });

    test("Meko sign-in: a second start reuses the first registration, and visitors arriving together share one", async () => {
      const { make, done } = await open();
      let registrations = 0;
      const fakeFetch = (async () => {
        registrations++;
        await new Promise((r) => setTimeout(r, 20));
        return new Response(JSON.stringify({ client_id: `client-${registrations}`, client_secret: "s3cret" }), { status: 201 });
      }) as typeof fetch;
      try {
        const s1 = await make();
        const deps = (st: AppStore) => ({ store: async () => st, fetch: fakeFetch, legacy: () => null });
        const first = await Promise.all(Array.from({ length: 5 }, () => ensureClient(deps(s1))));
        assert.equal(registrations, 1, "five visitors at once: one registration");
        assert.ok(first.every((c) => c.client_id === "client-1"));
        await s1.close();
        forgetClientCache(); // a restart: nothing kept in memory
        const s2 = await make();
        const again = await ensureClient(deps(s2));
        assert.equal(registrations, 1, "the restarted site registered nothing");
        assert.equal(again.client_id, "client-1");
        // A new site address does need its own registration.
        forgetClientCache();
        const before = process.env.UNSAY_ORIGIN;
        process.env.UNSAY_ORIGIN = "https://elsewhere.example";
        try { assert.equal((await ensureClient(deps(s2))).client_id, "client-2"); } finally {
          if (before === undefined) delete process.env.UNSAY_ORIGIN; else process.env.UNSAY_ORIGIN = before;
        }
        await s2.close();
        forgetClientCache();
      } finally { await done(); }
    });

    test("nothing stored holds the words after a job", async () => {
      const { make, done } = await open();
      try {
        const s = await make();
        s.jobs.save({ ...state("job2"), steps: { "remove:memory:m1": { state: "done", result: { outcome: "gone" } } } as never });
        await s.saveJobPage("job2", "sess", { label: "side door code", copies: [{ preview: "the side door code is [hidden]" }] });
        await s.jobs.flush();
        assert.equal((await s.dumpAll()).includes(WORDS), false);
        await s.close();
      } finally { await done(); }
    });
  });
}

shared("file store", async () => {
  const dir = mkdtempSync(join(tmpdir(), "unsay-store-"));
  return { make: async () => { const s = new FileStore(dir); await s.init(); return s; }, done: async () => rmSync(dir, { recursive: true, force: true }) };
});

const ENV_FILE = join(import.meta.dirname, "..", "..", "..", ".env");
const PG = process.env.DATABASE_URL_TEST ?? (existsSync(ENV_FILE) ? parseEnv(readFileSync(ENV_FILE, "utf8"))["DATABASE_URL_TEST"] : undefined);
if (!PG) {
  test("Postgres store", { skip: "DATABASE_URL_TEST is not set" }, () => {});
} else {
  const schemas: string[] = [];
  // Every Postgres test below waits on this one connection, so a single DNS failure at the start
  // failed all 11 at once (Neon's DNS fails now and then: TEST_REPORT runs 19 and 24). It is retried
  // on network errors only, after 2, 5 and 15 s; any other error, and every assertion, fails as before.
  const NETWORK = new Set(["ENOTFOUND", "EAI_AGAIN", "ECONNRESET", "ETIMEDOUT", "ECONNREFUSED"]);
  let admin!: pg.Client;
  const ready = (async () => {
    for (const wait of [0, 2000, 5000, 15000]) {
      if (wait) await new Promise((r) => setTimeout(r, wait));
      const c = new pg.Client({ connectionString: PG });
      try { await c.connect(); admin = c; return; } catch (e) {
        await c.end().catch(() => undefined);
        const code = (e as { code?: string }).code ?? "";
        if (!NETWORK.has(code) || wait === 15000) throw e;
        console.error(`Postgres tests: ${code} connecting to the test database, trying again`);
      }
    }
  })();
  after(async () => {
    if (!admin) return;
    for (const s of schemas) await admin.query(`DROP SCHEMA IF EXISTS ${s} CASCADE`);
    await admin.end();
  });
  shared("Postgres store", async () => {
    await ready;
    const schema = `unsay_test_${randomBytes(4).toString("hex")}`;
    await admin.query(`CREATE SCHEMA ${schema}`);
    schemas.push(schema);
    return { make: async () => { const s = new PgStore(PG, { schema }); await s.init(); return s; }, done: async () => {} };
  });
  test("counting on production: a failed open is tried again, not cached, and closing never throws", async () => {
    await ready;
    const schema = `unsay_test_${randomBytes(4).toString("hex")}`;
    await admin.query(`CREATE SCHEMA ${schema}`);
    schemas.push(schema);
    const { countOnProduction, closeProductionCount } = await import("../lib/store/count.ts");
    const before = process.env.DATABASE_URL;
    try {
      process.env.DATABASE_URL = "postgresql://nobody:nothing@unsay-no-such-host.invalid/db";
      await assert.rejects(countOnProduction({ memory_search: 1 }, "test"), "an unreachable database fails");
      await closeProductionCount(); // must not throw after a failed open
      process.env.DATABASE_URL = PG;
      process.env.UNSAY_COUNT_SCHEMA = schema;
      assert.equal(await countOnProduction({ memory_search: 2, conversation_add_message: 1 }, "test"), true, "the next call opens again and counts");
      await closeProductionCount();
      const n = await admin.query(`SELECT count(*)::int n FROM ${schema}.unsay_usage_log`);
      assert.equal(n.rows[0].n, 1);
    } finally {
      if (before === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = before;
      delete process.env.UNSAY_COUNT_SCHEMA;
      await closeProductionCount();
    }
  });

  test("five servers starting at once on one database: one creates the tables, none waits forever, and a sixth starts after", async () => {
    await ready;
    const schema = `unsay_test_${randomBytes(4).toString("hex")}`;
    await admin.query(`CREATE SCHEMA ${schema}`);
    schemas.push(schema);
    const stores = Array.from({ length: 5 }, () => new PgStore(PG, { schema, max: 1 }));
    await Promise.all(stores.map((x) => x.init()));
    const held = await admin.query("SELECT count(*)::int n FROM pg_locks WHERE locktype = 'advisory' AND objid = 727274");
    assert.equal(held.rows[0].n, 0, "no advisory lock is left held");
    const sixth = new PgStore(PG, { schema, max: 1 });
    await sixth.init();
    await Promise.all([...stores, sixth].map((x) => x.close()));
  });

  test("Postgres store makes every table it lists", async () => {
    await ready;
    const schema = `unsay_test_${randomBytes(4).toString("hex")}`;
    await admin.query(`CREATE SCHEMA ${schema}`);
    schemas.push(schema);
    const s = new PgStore(PG, { schema });
    await s.init();
    const t = await admin.query<{ table_name: string }>("SELECT table_name FROM information_schema.tables WHERE table_schema = $1", [schema]);
    assert.deepEqual(t.rows.map((r) => r.table_name).sort(), [...TABLES].sort());
    await s.close();
  });
}

test("fake mode never uses the database named by UNSAY_ENV_FILE, and only .env files are accepted", async () => {
  const { databaseUrl } = await import("../lib/store/index.ts");
  const keep = { ...process.env };
  try {
    delete process.env.DATABASE_URL;
    delete process.env.UNSAY_STORE;
    process.env.UNSAY_ENV_FILE = ".env.live";
    process.env.UNSAY_FAKE_MEKO = "1";
    assert.throws(() => databaseUrl(), /Fake mode does not use/);
    delete process.env.UNSAY_FAKE_MEKO;
    process.env.UNSAY_ENV_FILE = "../secrets.txt";
    assert.throws(() => databaseUrl(), /must be a .env file/);
    process.env.UNSAY_STORE = "files";
    assert.equal(databaseUrl(), null, "UNSAY_STORE=files wins");
  } finally {
    for (const k of ["DATABASE_URL", "UNSAY_STORE", "UNSAY_ENV_FILE", "UNSAY_FAKE_MEKO"]) {
      if (keep[k] === undefined) delete process.env[k]; else process.env[k] = keep[k];
    }
  }
});
