// N full demo runs against a local server with the live demo on. Saves each run and its
// receipt to evidence/demo/. Usage: node scripts/e2e/demo-live-runs.mjs 3 [base-url]
import { writeFileSync, mkdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
const n = Number(process.argv[2] ?? 1);
const base = process.argv[3] ?? "http://localhost:3000";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
mkdirSync("evidence/demo", { recursive: true });
for (let i = 0; i < 60; i++) { try { if ((await fetch(base)).ok) break; } catch {} await sleep(2000); }
for (let k = 1; k <= n; k++) {
  let cookie = "";
  const call = async (path, post) => {
    const res = await fetch(base + path, { method: post ? "POST" : "GET", headers: { ...(post ? { origin: base } : {}), ...(cookie ? { cookie } : {}) } });
    const set = res.headers.get("set-cookie"); if (set) cookie = set.split(";")[0];
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  const t0 = Date.now();
  let r = await call("/api/demo/start", true);
  if (r.status !== 200) { console.log(`run ${k}: start failed ${r.status} ${JSON.stringify(r.body)}`); break; }
  const id = r.body.id;
  r = await call(`/api/demo/${id}/ask`, true);
  r = await call(`/api/demo/${id}/unsay`, true);
  for (let i = 0; i < 300 && r.body?.step3?.state === "running"; i++) { await sleep(2000); r = await call(`/api/demo/${id}/poll`); }
  if (r.body?.step3?.state === "done") r = await call(`/api/demo/${id}/ask-again`, true);
  const run = r.body;
  const secs = Math.round((Date.now() - t0) / 1000);
  writeFileSync(`evidence/demo/live-run-${k}.json`, JSON.stringify({ ...run, visitor: "", seconds: secs }, null, 2) + "\n");
  let verified = "no receipt";
  if (run.step3?.receiptId) {
    const rec = await (await fetch(`${base}/api/receipt/${run.step3.receiptId}`)).json();
    writeFileSync(`evidence/demo/live-run-${k}-receipt.json`, JSON.stringify(rec, null, 2) + "\n");
    try { verified = execFileSync(process.execPath, ["scripts/verify.mjs", `evidence/demo/live-run-${k}-receipt.json`], { encoding: "utf8" }).split("\n")[0]; } catch (e) { verified = "verify FAILED"; }
  }
  const searches = ["context_search", "memory_search", "knowledgebase_search"].reduce((a, t) => a + (run.calls[t] ?? 0), 0);
  console.log(`run ${k}: ${secs}s | step1 answered ${run.step1?.answered} (shared ${run.step1?.shared}) | step2 ${run.step2?.answered} | step3 ${run.step3?.state} ${run.step3?.result ?? run.step3?.error ?? ""} | step4 answered ${run.step4?.answered}`);
  console.log(`   searches ${searches}, turns ${run.calls.conversation_add_message ?? 0} | calls ${JSON.stringify(run.calls)} | refill in run ${JSON.stringify(run.refillCalls ?? {})} | ${verified}`);
}
