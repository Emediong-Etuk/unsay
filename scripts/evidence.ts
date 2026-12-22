// Recalculates every number the README states from the raw files in evidence/, and fails if
// the README says something else. (BUILD_PROMPT section 10, "Rebuild".)
//   npm run evidence
import { readFileSync } from "node:fs";

const j = (p: string) => JSON.parse(readFileSync(p, "utf8"));
const readme = readFileSync("README.md", "utf8").replace(/\s+/g, " ");
const claims: { what: string; text: string }[] = [];
const claim = (what: string, text: string) => claims.push({ what, text });

// T1: memories deleted, still returned by search.
const t1 = j("evidence/phase0/t1_run.json");
if (t1.memories_left_after_delete !== 0) throw new Error("T1: memories were left after delete");
claim("T1", `still read back ${t1.still_returned_by_context_search} of ${t1.memories_extracted}`);
claim("T1 facts saved", `we saved ${t1.rows.length} made-up facts`);

// B5: the Viewer read a conversation deleted in T4.
const t4 = j("evidence/phase0/t4_run.json");
const b5 = j("evidence/phase0b/b5_result.json");
const f = b5.viewer.facts.thornbury;
if (!(f.conversation_deleted && f.value_returned_by_context_search && !f.value_in_viewer_conversation_list && b5.viewer.grant === "viewer")) throw new Error("B5 does not show the leak");
const mins = Math.floor((Date.parse(b5.viewer.at) - Date.parse(t4.deleted_at)) / 60000);
claim("B5 wait", `${Math.floor(mins / 60)} hours ${mins % 60} minutes after its owner deleted it`);
claim("B5 delete time", `at ${t4.deleted_at.slice(11, 19)} UTC`);
claim("B5 read time", `At ${b5.viewer.at.slice(11, 19)} UTC`);

// Live demo runs.
const runs = [1, 2, 3].map((k) => j(`evidence/demo/live-run-${k}.json`));
const gone = runs.filter((r) => r.step3?.result === "gone").length;
claim("demo runs", `${gone} of ${runs.length} runs Gone`);
const r1 = j("evidence/demo/live-run-1-receipt.json");
claim("sample receipt", `job \`${r1.job_id}\`, result ${r1.result === "gone" ? "Gone" : r1.result}`);
claim("signing key", `\`${r1.signature.key_id}\``);

// B8 and its repeat: when the stored copy was first seen gone.
const firstGone = (checks: { minutes_after_delete: number; stored_copy_gone: boolean }[]) => checks.find((c) => c.stored_copy_gone)?.minutes_after_delete;
const b8 = firstGone(j("evidence/phase0b/b8_state.json").checks);
const b8x = Object.values<any>(j("evidence/phase0b/b8x_state.json").facts).map((x) => firstGone(x.checks));
const all = [b8, ...b8x];
if (all.some((m) => m === undefined)) throw new Error("B8: a sample never reached gone");
claim("B8 samples", `gone in ${all.length} of ${all.length} samples`);
const under1 = b8x.filter((m) => m! <= 1).length, by15 = b8x.filter((m) => m! > 1 && m! <= 15).length;
if (under1 !== 1 || by15 !== 2 || !(b8! > 30 && b8! <= 60)) throw new Error(`B8 timings changed: ${JSON.stringify(all)}`);
claim("B8 timings", "under 1 minute, by 15 minutes twice, between 30 and 60 minutes once");

// Exact-text move.
const rs = j("evidence/phase0b/restore_result.json");
claim("move exact", `${rs.a_exact} of ${rs.a_total} copies matched the original text exactly`);

let bad = 0;
for (const c of claims) {
  const ok = readme.includes(c.text);
  if (!ok) bad++;
  console.log(`${ok ? "ok  " : "FAIL"} ${c.what}: "${c.text}"`);
}
if (bad) { console.error(`\n${bad} README number(s) differ from the evidence.`); process.exit(1); }
console.log(`\nAll ${claims.length} README numbers match the evidence.`);
