// The four demo steps against a dev server started with UNSAY_FAKE_MEKO=1.
const base = process.argv[2] ?? "http://localhost:3000";
let cookie = "";
const call = async (path, post) => {
  const res = await fetch(base + path, { method: post ? "POST" : "GET", headers: { ...(post ? { origin: base } : {}), ...(cookie ? { cookie } : {}) } });
  const set = res.headers.get("set-cookie");
  if (set) cookie = set.split(";")[0];
  return { status: res.status, body: await res.json().catch(() => null) };
};
const fail = (m) => { console.log("FAIL:", m); process.exit(1); };
for (let i = 0; i < 60; i++) { try { if ((await fetch(base)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 2000)); }

console.log("status:", JSON.stringify((await call("/api/demo/status")).body).slice(0, 120));
let r = await call("/api/demo/start", true);
if (r.status !== 200) fail(JSON.stringify(r.body));
const id = r.body.id;
console.log("step 1 (deleted conversation) answered:", r.body.step1.answered, "|", r.body.step1.passage?.slice(0, 70));
r = await call(`/api/demo/${id}/ask`, true);
console.log("step 2 answered:", r.body.step2.answered, "| question:", r.body.question);
r = await call(`/api/demo/${id}/unsay`, true);
for (let i = 0; i < 120 && r.body.step3?.state === "running"; i++) { await new Promise((x) => setTimeout(x, 1000)); r = await call(`/api/demo/${id}/poll`); }
console.log("step 3:", r.body.step3.state, "| result:", r.body.step3.result, "| outcomes:", r.body.step3.places.map((p) => p.outcome).join(","));
r = await call(`/api/demo/${id}/ask-again`, true);
console.log("step 4 answered:", r.body.step4.answered);
console.log("calls this run:", JSON.stringify(r.body.calls), "| pool refill in this run:", JSON.stringify(r.body.refillCalls ?? {}), "| step 1 shared:", r.body.step1.shared, "checked", r.body.step1.checkedAt);
const other = await fetch(`${base}/api/demo/${id}/poll`);
console.log("another visitor reading this run:", other.status);
const cross = await fetch(`${base}/api/demo/start`, { method: "POST", headers: { origin: "https://evil.example" } });
console.log("cross-site start:", cross.status);
if (!r.body.step1.answered || !r.body.step2.answered || r.body.step4.answered || r.body.step3.result !== "gone") fail("unexpected demo result");
