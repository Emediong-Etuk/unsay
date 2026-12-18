// End-to-end run of the own-datapack flow against a dev server started with UNSAY_FAKE_MEKO=1.
// Usage: node scripts/e2e/own-flow-fake.mjs [base-url]
import { readdirSync, readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";

const base = process.argv[2] ?? "http://localhost:3000";
const WORDS = "4471-KX";
let cookie = "";
const call = async (path, body) => {
  const res = await fetch(base + path, {
    method: body ? "POST" : "GET",
    headers: { ...(body ? { "content-type": "application/json", origin: base } : {}), ...(cookie ? { cookie } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const set = res.headers.get("set-cookie");
  if (set) cookie = set.split(";")[0];
  const text = await res.text();
  return { status: res.status, body: (() => { try { return JSON.parse(text); } catch { return text; } })() };
};
const fail = (m) => { console.log("FAIL:", m); process.exit(1); };

for (let i = 0; i < 60; i++) { try { if ((await fetch(base)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 2000)); }

let r = await call("/api/connect/key", { apiKey: "fake" });
if (r.status !== 200) fail(`connect ${r.status} ${JSON.stringify(r.body)}`);
const me = (await call("/api/me")).body;
const studio = me.datapacks.find((d) => d.name === "studio-notes");
const support = me.datapacks.find((d) => d.name === "support-desk");
console.log("datapacks:", me.datapacks.map((d) => d.name).join(", "));

r = await call("/api/scan", { datapackId: studio.id, label: "side door code at the Larch Street studio", words: WORDS });
if (r.status !== 200) fail(`scan ${r.status} ${JSON.stringify(r.body)}`);
const job = r.body;
console.log("scan studio-notes:", job.copies.length, "copies,", job.copies.map((c) => c.store).join("/"), "| route:", job.route.route);
if (JSON.stringify(job).includes(WORDS)) fail("scan reply holds the words");

r = await call("/api/scan", { datapackId: studio.id, label: "the code 4471-KX", words: WORDS });
console.log("label containing the words refused:", r.status === 400);

r = await call(`/api/job/${job.id}/approve`, { keys: [...job.copies.map((c) => c.key), "memory:not-from-the-finder"] });
console.log("unknown key refused:", r.status === 400, r.body.error);
r = await call(`/api/job/${job.id}/approve`, { keys: job.copies.map((c) => c.key) });
if (r.status !== 200) fail(`approve ${JSON.stringify(r.body)}`);
let v = r.body;
for (let i = 0; i < 120 && !["done", "failed", "stopped"].includes(v.state); i++) { await new Promise((x) => setTimeout(x, 1000)); v = (await call(`/api/job/${job.id}`)).body; }
console.log("job:", v.state, "| outcomes:", v.outcomes.map((o) => `${o.store}=${o.outcome}`).join(", "), "| checker:", v.report?.overall);
if (!v.receiptId) fail(`no receipt: ${JSON.stringify(v.events)}`);

const rec = await call(`/api/receipt/${v.receiptId}`);
const dir = mkdtempSync(join(tmpdir(), "unsay-e2e-"));
writeFileSync(join(dir, "receipt.json"), JSON.stringify(rec.body));
console.log(execFileSync(process.execPath, ["scripts/verify.mjs", join(dir, "receipt.json")], { encoding: "utf8" }).trim());
const page = await call(`/receipt/${v.receiptId}`);
console.log("receipt page:", page.status, "| guessed id:", (await call("/receipt/AAAAAAAAAAAAAAAAAAAAAAAA")).status);

r = await call("/api/scan", { datapackId: support.id, label: "refund window for annual plans", words: "45 days from the renewal date" });
console.log("scan support-desk:", r.body.copies?.length, "copies | route:", r.body.route?.route, "| moves allowed:", r.body.movesAllowed);
const mv = await call(`/api/job/${r.body.id}/approve`, { keys: r.body.copies.map((c) => c.key) });
console.log("move refused while switched off:", mv.status === 400, mv.body.error);

// Leak check: nothing the server wrote may hold the words.
const files = [];
const walk = (d) => { for (const e of readdirSync(d, { withFileTypes: true })) e.isDirectory() ? walk(join(d, e.name)) : files.push(join(d, e.name)); };
walk(".data");
const leaks = files.filter((f) => readFileSync(f, "utf8").includes(WORDS) || readFileSync(f, "utf8").includes("45 days from the renewal"));
console.log(`leak check: ${files.length} files in .data, ${leaks.length} hold the words`);
if (leaks.length) fail(leaks.join(", "));
