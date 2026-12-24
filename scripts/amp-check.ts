// Re-checks AMP once (finding 20): the same two read-only GETs, no searches, no writes.
//   node scripts/amp-check.ts
// Keeps only the status, the error text of a refusal, and the names of the fields of an answer:
// an AMP answer could hold a connection string or a password, so no value of a 2xx answer is kept.
import { writeFileSync, mkdirSync } from "node:fs";
import { loadEnv, rest, Usage } from "./lib/meko.ts";

loadEnv();
const DP = "26800a7d-a91f-4084-8f24-0a9fc14dcd92"; // unsay-phase0b-b1, hackathon account (as in finding 20)
const usage = new Usage("evidence/phase0b/usage.json", { context_search: 0, turns: 0 });
const shape = (b: unknown): unknown =>
  Array.isArray(b) ? { array_length: b.length, item_fields: b[0] && typeof b[0] === "object" ? Object.keys(b[0] as object).sort() : null }
  : b && typeof b === "object" ? { fields: Object.keys(b as object).sort() } : { text_length: String(b ?? "").length };
const out: Record<string, unknown> = { at: new Date().toISOString(), account: "hackathon (MEKO_API_KEY)", datapack: "unsay-phase0b-b1", calls: [] as unknown[] };
for (const path of [`/datapacks/${DP}/amp/core-budget`, `/datapacks/${DP}/amp/clusters`]) {
  const r = await rest("GET", path, usage, "amp re-check 24 Dec");
  const ok = r.status >= 200 && r.status < 300;
  const refusal = !ok ? (typeof r.body === "string" ? r.body.slice(0, 200) : JSON.stringify(r.body).slice(0, 300)) : null;
  (out["calls"] as unknown[]).push({ path: path.replace(DP, "{unsay-phase0b-b1}"), status: r.status, ...(ok ? { answer_shape: shape(r.body) } : { answer: refusal }) });
}
const text = JSON.stringify(out, null, 2);
if (/postgres(ql)?:\/\/|password|npg_/i.test(text)) throw new Error("refusing to save: the answer looks like it holds a credential");
mkdirSync("evidence/phase0b", { recursive: true });
writeFileSync("evidence/phase0b/amp_recheck_2026-12-24.json", text + "\n");
console.log(text);
