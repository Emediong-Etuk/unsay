// Load test: 25 visitors run the four-step demo at the same time against a fake-mode server
// (UNSAY_FAKE_MEKO=1, UNSAY_DEMO_RUNS_PER_HOUR raised). Checks that every run finishes, that no
// visitor can read another's run, and how long it took.  node scripts/e2e/load-fake.mjs [n] [base] [out name]
// With an allowance set on the server (UNSAY_ACCOUNT_*_LEFT), it also shows the reservation: only
// the runs that fit above the floor start, and the rest are refused.
import { writeFileSync, mkdirSync } from "node:fs";
const n = Number(process.argv[2] ?? 25);
const base = process.argv[3] ?? "http://localhost:3001";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const visitor = () => {
  let cookie = "";
  return async (path, post) => {
    const res = await fetch(base + path, { method: post ? "POST" : "GET", headers: { ...(post ? { origin: base } : {}), ...(cookie ? { cookie } : {}) } });
    const set = res.headers.get("set-cookie"); if (set) cookie = set.split(";")[0];
    return { status: res.status, body: await res.json().catch(() => null) };
  };
};
async function one(k) {
  const call = visitor();
  const t0 = Date.now();
  let r = await call("/api/demo/start", true);
  if (r.status !== 200) return { k, error: `start ${r.status} ${r.body?.error}` };
  const id = r.body.id;
  r = await call(`/api/demo/${id}/ask`, true);
  r = await call(`/api/demo/${id}/unsay`, true);
  for (let i = 0; i < 300 && r.body?.step3?.state === "running"; i++) { await sleep(1000); r = await call(`/api/demo/${id}/poll`); }
  if (r.body?.step3?.state === "done") r = await call(`/api/demo/${id}/ask-again`, true);
  return { k, id, call, seconds: (Date.now() - t0) / 1000, step2: r.body?.step2?.answered, step3: r.body?.step3?.state, result: r.body?.step3?.result, step4: r.body?.step4?.answered, receipt: !!r.body?.step3?.receiptId };
}
for (let i = 0; i < 60; i++) { try { if ((await fetch(base)).ok) break; } catch {} await sleep(2000); }
const t0 = Date.now();
const runs = await Promise.all(Array.from({ length: n }, (_, k) => one(k + 1)));
const wall = (Date.now() - t0) / 1000;
// Cross-reads: each visitor asks for the next visitor's run.
let crossOk = 0, crossTried = 0;
for (let k = 0; k < runs.length; k++) {
  const a = runs[k], b = runs[(k + 1) % runs.length];
  if (!a.call || !b.id || a.id === b.id) continue;
  crossTried++;
  if ((await a.call(`/api/demo/${b.id}/poll`)).status === 404) crossOk++;
}
const out = {
  at: new Date().toISOString(), visitors: n, wall_seconds: wall,
  finished: runs.filter((r) => r.step3 === "done").length, errors: runs.filter((r) => r.error).map((r) => r.error),
  results: runs.reduce((m, r) => ((m[r.result ?? r.error ?? r.step3] = (m[r.result ?? r.error ?? r.step3] ?? 0) + 1), m), {}),
  receipts: runs.filter((r) => r.receipt).length, distinct_run_ids: new Set(runs.map((r) => r.id).filter(Boolean)).size,
  cross_reads_refused: `${crossOk} of ${crossTried}`, slowest_seconds: Math.max(...runs.map((r) => r.seconds ?? 0)),
};
mkdirSync("evidence/load", { recursive: true });
writeFileSync(`evidence/load/${process.argv[4] ?? "load-fake"}.json`, JSON.stringify(out, null, 2) + "\n");
console.log(JSON.stringify(out, null, 1));
