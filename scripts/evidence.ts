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

// Tests: the newest "All tests" row of the test report, and the load files.
const report = readFileSync("evidence/TEST_REPORT.md", "utf8");
const tot = /\| \*\*All tests\*\* \| \*\*(\d+) passed, 0 failed, 0 skipped\*\* \((\d+) Node, (\d+) browser: 16 each/.exec(report);
if (!tot || Number(tot[1]) !== Number(tot[2]) + Number(tot[3]) || Number(tot[3]) !== 48) throw new Error("TEST_REPORT: the All tests row does not add up");
claim("Node tests", `${tot[2]} Node tests passed`);
claim("browser tests", "16 of 16 browser tests in each of Chrome, Firefox and WebKit; 0 failed");
const lf = j("evidence/load/load-fake.json");
if (lf.results.gone !== lf.visitors || lf.cross_reads_refused !== `${lf.visitors} of ${lf.visitors}`) throw new Error("load: not every visitor was Gone and isolated");
for (const n of ["load-fake-budget", "load-pg-budget"]) {
  const b = j(`evidence/load/${n}.json`);
  if (b.finished !== 3 || b.visitors - b.finished !== 22) throw new Error(`${n}: not 3 started and 22 refused`);
}
const pgb = j("evidence/load/load-pg-budget.json");
if (pgb.floor_held !== true || pgb.reservations_still_open !== 0) throw new Error("load-pg-budget: the floor did not hold");
claim("load", `${lf.visitors} visitors at once`);
claim("load budgeted", `3 started, 22 refused, and the judges' floor held, on files and on Postgres`);

const slides = readFileSync("docs/SLIDES.md", "utf8").replace(/\s+/g, " ");
const slideClaim = `${tot[1]} tests passed, 0 failed (${tot[2]} Node`;
console.log(`${slides.includes(slideClaim) ? "ok  " : "FAIL"} SLIDES tests: "${slideClaim}"`);
if (!slides.includes(slideClaim)) { console.error("SLIDES.md's test number differs from the test report."); process.exit(1); }

// The live quick-route jobs.
const lj = j("evidence/jobs/live-jobs.json");
const withFact = lj.jobs.filter((x: any) => x.result !== "nothing_left");
if (lj.jobs.some((x: any) => x.result === undefined) || "undefined" in lj.results) throw new Error("live jobs: a job has no result");
const lost = withFact.reduce((a: number, x: any) => a + (x.memories_lost ?? 0), 0);
const wrongGone = withFact.filter((x: any) => x.result === "gone" && x.still_listed_after > 0).length;
const goneJobs = withFact.filter((x: any) => x.result === "gone").length;
// The first try and the follow-ups are separate lines. A follow-up's calls are taken off "used" for the first try.
const fus = withFact.flatMap((x: any) => (x.follow_ups ?? []).map((f: any) => ({ job: x.job, ...f })));
const kindOf = (c: Record<string, number>) => ({ ms: (c["context_search"] ?? 0) + (c["memory_search"] ?? 0), kb: c["knowledgebase_search"] ?? 0, t: c["conversation_add_message"] ?? 0 });
const fuUsed = fus.reduce((a: any, f: any) => { const k = kindOf(f.calls ?? {}); return { ms: a.ms + k.ms, kb: a.kb + k.kb, t: a.t + k.t }; }, { ms: 0, kb: 0, t: 0 });
claim("live jobs, first try", `${goneJobs} of ${withFact.length} Gone, ${lj.results.hidden_not_erased ?? 0} hidden not erased, ${lj.results.cant_tell ?? 0} can't tell; ${lost} memories lost and ${wrongGone} wrong Gone; ${lj.used.memorySearches - fuUsed.ms} memory searches, ${lj.used.kbSearches - fuUsed.kb} knowledge searches and ${lj.used.turns - fuUsed.t} turns`);
const latest = (x: any) => (x.follow_ups?.length ? x.follow_ups.at(-1).result : x.result);
const after: Record<string, number> = {};
for (const x of withFact) after[latest(x)] = (after[latest(x)] ?? 0) + 1;
const fuLost = fus.reduce((a: number, f: any) => a + (f.memories_lost ?? 0), 0);
claim("live jobs, after follow-ups", `${after["gone"] ?? 0} of ${withFact.length} Gone, ${after["hidden_not_erased"] ?? 0} hidden not erased, ${after["cant_tell"] ?? 0} can't tell, after ${fus.length} follow-up${fus.length === 1 ? "" : "s"} (${fus.map((f: any) => `job ${f.job}: ${f.first_result.replace(/_/g, " ")} to ${f.result}`).join("; ")}); ${fuLost} memories lost; ${fuUsed.ms} memory searches, ${fuUsed.kb} knowledge search${fuUsed.kb === 1 ? "" : "es"} and ${fuUsed.t} turns more`);
// Job 41 stays Can't tell: the reason, read from its own receipt.
{
  const j41 = lj.jobs.find((x: any) => x.job === 41);
  const twin = lj.jobs.find((x: any) => x.job !== 41 && x.label === j41.label);
  const chk = (s: string) => j41.receipt.checks.find((c: any) => c.store === s);
  const m = chk("memory"), c = chk("conversation");
  const nothing = (k: any) => Object.values(k.found).every((v) => v === 0);
  if (j41.result !== "cant_tell" || j41.receipt.result !== "cant_tell" || (j41.follow_ups ?? []).length || (j41.rechecks ?? []).length) throw new Error("job 41: expected Can't tell, with no follow-up or re-check");
  if (!twin) throw new Error("job 41: no other job shares its label");
  const said = (x: any) => (x.result === "gone" ? "Gone" : x.result === "cant_tell" ? "Can't tell" : x.result.replace(/_/g, " "));
  claim("job 41", `Job 41 stays Can't tell. Its receipt: memory ${said(m)}, its control (${m.control.kind}) ${m.control.found ? "found" : "not found"}; conversation ${said(c)}: ${c.listing.read} of ${c.listing.total} conversations read and ${c.questions_asked} questions asked, ${nothing(c) ? "nothing found" : "something found"}, but its control did not come back${c.control.found === false && c.control.kind.startsWith("search off: setting re-read and a fresh test message") ? ": with search off, the control is to re-read the setting and send a fresh test message, which Meko must answer datapack_opted_out, and the receipt records it as not found, without saying which of the two steps failed" : " (unexpected control)"}. Not re-checked: Unsay never keeps the words, so an exact re-check is impossible afterwards, and a re-check by label and code shape couldn't tell job 41's code from job ${twin.job}'s, which has the same label`);
}

// Learning (section 6.6), fake server.
const lf6 = j("evidence/learning/learning-fake.json");
claim("learning", `First 10 jobs: ${lf6.first_10.avg_remover_seconds} s in the Remover and ${lf6.first_10.avg_memory_listings} memory listings on average; next 10, with the wait set from unsay-log: ${lf6.next_10.avg_remover_seconds} s and ${lf6.next_10.avg_memory_listings} listings; ${lf6.first_10.gone + lf6.next_10.gone} of 20 Gone`);

let bad = 0;
for (const c of claims) {
  const ok = readme.includes(c.text);
  if (!ok) bad++;
  console.log(`${ok ? "ok  " : "FAIL"} ${c.what}: "${c.text}"`);
}
// No claim that Meko was told about a finding: the findings are stated as measured, nothing more.
const told = /report(ed|ing)? (it |this |them )?to Meko|Meko (was|has been) (told|informed|notified)/i;
for (const f of ["README.md", "docs/PITCH.md", "docs/SLIDES.md", "docs/MEKO_FINDINGS.md", "docs/TRY_IT.md"]) {
  const hit = readFileSync(f, "utf8").split("\n").findIndex((l) => told.test(l));
  if (hit >= 0) { bad++; console.log(`FAIL ${f}:${hit + 1} claims Meko was told`); }
}
if (bad) { console.error(`\n${bad} check(s) failed.`); process.exit(1); }
console.log(`\nAll ${claims.length} README numbers match the evidence.`);
