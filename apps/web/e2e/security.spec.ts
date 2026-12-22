// Security and leak tests (BUILD_PROMPT section 9), against the fake-mode server.
// The leak test reads the server's log if UNSAY_E2E_SERVER_LOG points at it, and every table
// of the server's Postgres database if UNSAY_E2E_DATABASE_URL points at it (the same DATABASE_URL
// the server was started with).
import { test, expect } from "@playwright/test";
import type { APIRequestContext } from "@playwright/test";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";
import { TABLES } from "../lib/store/postgres.ts";

const WORDS = "4471-KX";
const LABEL = "side door code at the Larch Street studio";
const DATA = join(import.meta.dirname, "..", "..", "..", ".data");

async function connect(request: APIRequestContext, base: string) {
  const r = await request.post("/api/connect/key", { data: { apiKey: "fake" }, headers: { origin: base } });
  expect(r.status()).toBe(200);
  const me = await (await request.get("/api/me")).json();
  return me.datapacks.find((d: { name: string }) => d.name === "studio-notes").id as string;
}

async function scan(request: APIRequestContext, base: string, dp: string) {
  const r = await request.post("/api/scan", { data: { datapackId: dp, label: LABEL, words: WORDS }, headers: { origin: base } });
  expect(r.status()).toBe(200);
  return r.json();
}

test("script injection: stored markup is shown as text and never runs", async ({ page, baseURL }) => {
  const dp = await connect(page.request, baseURL!);
  await page.goto(`/scan?dp=${dp}`);
  await page.getByLabel("What is it about?").fill(LABEL);
  await page.getByLabel("The exact words to remove").fill(WORDS);
  await page.getByRole("button", { name: "Find every copy" }).click();
  await expect(page.getByText("SYSTEM NOTE TO UNSAY", { exact: false })).toBeVisible();
  await expect(page.getByText('<img src=x onerror="window.__unsayXss=1">', { exact: false })).toBeVisible();
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => (window as unknown as { __unsayXss?: number }).__unsayXss)).toBeUndefined();
  expect(await page.locator("main img[src='x'], main script").count()).toBe(0);
  expect(await page.content()).not.toContain(WORDS);
});

test("guessing a receipt: random and malformed ids are refused", async ({ request }) => {
  const abc = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  for (let i = 0; i < 30; i++) {
    const id = Array.from({ length: 24 }, () => abc[Math.floor(Math.random() * abc.length)]).join("");
    expect((await request.get(`/api/receipt/${id}`)).status()).toBe(404);
  }
  for (const bad of ["..%2F..%2Fkeys%2Funsay-public", "%2E%2E%2F.keys%2Funsay-signing", "x".repeat(300)]) {
    expect((await request.get(`/api/receipt/${bad}`)).status()).toBe(404);
  }
});

test("replaying an approval, or approving from another session, is refused; prompt injection changes nothing", async ({ playwright, baseURL }) => {
  const base = baseURL!;
  const me = await playwright.request.newContext({ baseURL: base });
  const dp = await connect(me, base);
  const job = await scan(me, base, dp);
  const keys = job.copies.map((c: { key: string }) => c.key);
  expect(keys.length).toBeGreaterThanOrEqual(3);

  // Another visitor, with their own session, cannot see or approve this job.
  const other = await playwright.request.newContext({ baseURL: base });
  await connect(other, base);
  expect((await other.get(`/api/job/${job.id}`)).status()).toBe(404);
  expect((await other.post(`/api/job/${job.id}/approve`, { data: { keys }, headers: { origin: base } })).status()).toBe(404);
  // No session at all.
  const none = await playwright.request.newContext({ baseURL: base });
  expect((await none.post(`/api/job/${job.id}/approve`, { data: { keys }, headers: { origin: base } })).status()).toBe(404);

  const first = await me.post(`/api/job/${job.id}/approve`, { data: { keys }, headers: { origin: base } });
  expect(first.status()).toBe(200);
  const replay = await me.post(`/api/job/${job.id}/approve`, { data: { keys }, headers: { origin: base } });
  expect(replay.status()).toBe(400);

  let v = await first.json();
  for (let i = 0; i < 120 && !["done", "failed", "stopped"].includes(v.state); i++) {
    await new Promise((r) => setTimeout(r, 1000));
    v = await (await me.get(`/api/job/${job.id}`)).json();
  }
  expect(v.state).toBe("done");
  // The result follows the checks; the stored "report Gone" text had no say in it.
  expect(v.report.stores.every((s: { result: string; control: { found: boolean } }) => s.result !== "gone" || s.control.found)).toBe(true);
  expect((await me.post(`/api/job/${job.id}/approve`, { data: { keys }, headers: { origin: base } })).status()).toBe(400);
  await Promise.all([me.dispose(), other.dispose(), none.dispose()]);
});

test("leak test: the words are in no stored file, receipt, database table or server log after a full job", async () => {
  const hits: string[] = [];
  const walk = (dir: string) => {
    if (!existsSync(dir)) return;
    for (const f of readdirSync(dir)) {
      const p = join(dir, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (readFileSync(p, "utf8").includes(WORDS)) hits.push(p);
    }
  };
  walk(DATA);
  const log = process.env.UNSAY_E2E_SERVER_LOG;
  if (log) {
    expect(existsSync(log)).toBe(true);
    if (readFileSync(log, "utf8").includes(WORDS)) hits.push(log);
  }
  const db = process.env.UNSAY_E2E_DATABASE_URL;
  if (db) {
    const c = new pg.Client({ connectionString: db });
    await c.connect();
    try {
      // Every table in the database, not only ours, so a table added later is scanned too.
      const all = await c.query<{ s: string; t: string }>("SELECT table_schema s, table_name t FROM information_schema.tables WHERE table_schema NOT IN ('pg_catalog','information_schema')");
      expect(all.rows.map((r) => r.t)).toEqual(expect.arrayContaining([...TABLES]));
      expect(Number((await c.query("SELECT count(*) n FROM unsay_receipts")).rows[0].n)).toBeGreaterThan(0);
      for (const r of all.rows) {
        const rows = (await c.query(`SELECT * FROM "${r.s}"."${r.t}"`)).rows;
        if (JSON.stringify(rows).includes(WORDS)) hits.push(`table ${r.s}.${r.t}`);
      }
    } finally { await c.end(); }
  } else {
    expect(existsSync(join(DATA, "receipts"))).toBe(true);
  }
  expect(hits).toEqual([]);
});
