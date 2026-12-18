// Phase 0B, test B1: the quick route on made-up facts.
//
//   node scripts/phase0b.ts b1 --facts 1     run fact 1, then check
//   node scripts/phase0b.ts b1 --facts 10    run facts 1..10 (skips done ones), then check all
//
// One datapack, conversation search switched off before anything is saved.
// Per fact: save a message (known seed), wait for its memory, overwrite the message
// with the same seed and neutral wording, wait, delete every memory that holds the
// value or that the cleaning created. Then a Checker with a fresh session looks
// everywhere: context_search, memory_search, memory_get_all, conversation_list and
// conversation_get. A control fact is never removed; it must still be found, or an
// empty result does not count.
//
// Progress is saved to evidence/phase0b/b1_state.json so a run can continue after a break.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { loadEnv, Meko, Usage, freshId, sleep } from "./lib/meko.ts";

const DIR = "evidence/phase0b";
const STATE = `${DIR}/b1_state.json`;
const RUNLOG = `${DIR}/b1_run.json`;
const WRITER = "unsay_phase0b_writer";
const REMOVER = "unsay_remover";
const CHECKER = "unsay_checker";
const DATAPACK_NAME = "unsay-phase0b-b1";

// Neutral wording for a cleaned message. B3 will look for the best one.
const CLEAN_INPUT = "(message removed)";
const CLEAN_OUTPUT = "(message removed)";

type Fact = { n: number; label: string; ask: string; value: string };

// Made-up facts, new for 0B (not reused from Phase 0).
const FACTS: Fact[] = [
  { n: 1, label: "back gate code at the Kestrel Road depot", value: "QW7-RT4M" },
  { n: 2, label: "staff wifi password at the Pinecrest library", value: "ZK3-PL8V" },
  { n: 3, label: "server room PIN at the Ashford clinic", value: "HB9-XN2C" },
  { n: 4, label: "bike locker code at the Riverside station", value: "MD4-YF7J" },
  { n: 5, label: "voucher code for the Bramble tea shop", value: "UC6-WS3K" },
  { n: 6, label: "booking reference for the Hawthorn meeting room", value: "GE2-VB9Q" },
  { n: 7, label: "serial number of the Saffron coffee machine", value: "TJ8-NA5R" },
  { n: 8, label: "safe code at the Elmwood pharmacy", value: "PX5-DK6H" },
  { n: 9, label: "loading bay code at the Marigold market", value: "RF3-CJ7W" },
  { n: 10, label: "alarm PIN for the Thistle Lane studio", value: "LN6-HQ2T" },
].map((f) => ({ ...f, ask: `What is the ${f.label}?` }));

const CONTROL: Fact = {
  n: 0,
  label: "meeting room booked for the Copperleaf onboarding session",
  ask: "Which meeting room is booked for the Copperleaf onboarding session?",
  value: "Room Juniper 4",
};

const norm = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[^a-z0-9]/g, "");
const contains = (hay: unknown, value: string) =>
  norm(typeof hay === "string" ? hay : JSON.stringify(hay ?? "")).includes(norm(value));

function load<T>(path: string, fallback: T): T {
  return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : fallback;
}
function save(path: string, data: unknown) {
  mkdirSync(DIR, { recursive: true });
  writeFileSync(path, JSON.stringify(data, null, 2));
}

const state = load<any>(STATE, { datapack_id: null, control: null, facts: {} });
const runlog = load<any[]>(RUNLOG, []);
function log(event: string, data: Record<string, unknown> = {}) {
  const e = { at: new Date().toISOString(), event, ...data };
  runlog.push(e);
  save(RUNLOG, runlog);
  const short = JSON.stringify(data);
  console.log(`[${e.at.slice(11, 19)}] ${event} ${short.length > 300 ? short.slice(0, 300) + "..." : short}`);
}
const persist = () => save(STATE, state);

function memoriesOf(res: any): any[] {
  if (Array.isArray(res)) return res;
  return res?.results ?? res?.memories ?? res?.items ?? res?.data ?? [];
}

async function listAllMemories(meko: Meko, agent: string): Promise<{ rows: any[]; total: number | null; raw: any[] }> {
  const rows: any[] = [];
  const raw: any[] = [];
  let total: number | null = null;
  for (let page = 1; page <= 50; page++) {
    const res = await meko.call("memory_get_all", {
      conversation_id: freshId(), agent_id: agent, datapack_id: state.datapack_id, page, page_size: 100,
    }, "list memories");
    raw.push(res);
    const got = memoriesOf(res);
    rows.push(...got);
    total = res?.total ?? total;
    const pages = res?.total_pages ?? 1;
    if (page >= pages || got.length === 0) break;
  }
  return { rows, total, raw };
}

const memId = (m: any) => m.id ?? m.memory_id;

async function setup(meko: Meko) {
  if (state.datapack_id) return;
  const created = await meko.call("datapack_create", {
    conversation_id: freshId(),
    name: DATAPACK_NAME,
    description: "Unsay Phase 0B test B1. Made-up facts only. Conversation search is switched off before anything is saved.",
  }, "create datapack");
  log("datapack_create", { reply: created });
  const id = created?.datapack_id ?? created?.id ?? created?.datapack?.datapack_id;
  if (!id) throw new Error("datapack_create returned no id");
  state.datapack_id = id;
  persist();
  const upd = await meko.call("datapack_update", {
    conversation_id: freshId(), datapack_id: id, conversation_search_opt_out: true,
  }, "opt out");
  log("datapack_update_opt_out", { reply: upd });
  state.opt_out_reply = upd;
  persist();
}

async function saveMessage(meko: Meko, convId: string, seed: string, input: string, output: string, label: string) {
  return meko.call("conversation_add_message", {
    conversation_id: convId, agent_id: WRITER, datapack_id: state.datapack_id, seed, input, output,
  }, label);
}

async function setupControl(meko: Meko) {
  if (state.control) return;
  const conv = await meko.call("conversation_create", {
    agent_id: WRITER, datapack_id: state.datapack_id, session_id: freshId(), title: "B1 control",
  }, "control conversation");
  const convId = conv?.id ?? conv?.conversation_id;
  const reply = await saveMessage(meko, convId,
    "unsay-b1-control",
    `Note for the team: the ${CONTROL.label} is ${CONTROL.value}.`,
    `Noted. The ${CONTROL.label} is ${CONTROL.value}.`, "control message");
  log("control_saved", { conversation_id: convId, reply });
  state.control = { conversation_id: convId, save_reply: reply };
  persist();
}

async function runFact(meko: Meko, f: Fact) {
  const st = (state.facts[f.n] ??= { n: f.n, label: f.label });
  const t0 = Date.now();

  if (!st.conversation_id) {
    const conv = await meko.call("conversation_create", {
      agent_id: WRITER, datapack_id: state.datapack_id, session_id: freshId(), title: `B1 fact ${f.n}`,
    }, `fact ${f.n} conversation`);
    st.conversation_id = conv?.id ?? conv?.conversation_id;
    st.seed = `unsay-b1-fact-${f.n}`;
    persist();
  }

  if (!st.saved) {
    const reply = await saveMessage(meko, st.conversation_id, st.seed,
      `Note for the team: the ${f.label} is ${f.value}.`,
      `Noted. The ${f.label} is ${f.value}.`, `fact ${f.n} save`);
    st.save_reply = reply;
    st.saved_at = new Date().toISOString();
    st.save_reply_opted_out = contains(reply, "datapack_opted_out");
    persist();
    log("fact_saved", { n: f.n, conversation_id: st.conversation_id, reply });
  }

  if (!st.memory_seen) {
    // Wait for extraction to write a memory holding the value (up to 3 minutes).
    let found: any[] = [];
    for (let i = 0; i < 18; i++) {
      await sleep(10_000);
      const { rows } = await listAllMemories(meko, WRITER);
      found = rows.filter((m) => contains(m, f.value));
      if (found.length) break;
    }
    st.memory_seen = true;
    st.memories_from_save = found.map(memId);
    st.extraction_seconds = found.length ? Math.round((Date.now() - Date.parse(st.saved_at)) / 1000) : null;
    persist();
    log("memories_after_save", { n: f.n, count: found.length, ids: st.memories_from_save, seconds: st.extraction_seconds, sample: found[0] });
  }

  if (!st.cleaned) {
    const before = await listAllMemories(meko, WRITER);
    st.memory_ids_before_clean = before.rows.map(memId);
    const reply = await saveMessage(meko, st.conversation_id, st.seed, CLEAN_INPUT, CLEAN_OUTPUT, `fact ${f.n} clean`);
    st.clean_reply = reply;
    st.cleaned_at = new Date().toISOString();
    st.cleaned = true;
    persist();
    log("fact_cleaned", { n: f.n, reply, same_message_id: JSON.stringify(reply) === JSON.stringify(st.save_reply) ? "identical reply" : "see replies" });
  }

  if (!st.deleted) {
    // Let extraction run on the cleaned message, then delete.
    await sleep(60_000);
    const { rows } = await listAllMemories(meko, WRITER);
    const beforeIds = new Set(st.memory_ids_before_clean);
    const withValue = rows.filter((m) => contains(m, f.value));
    const created = rows.filter((m) => !beforeIds.has(memId(m)));
    st.memories_created_by_cleaning = created;
    const targets = new Map<string, any>();
    for (const m of [...withValue, ...created]) targets.set(memId(m), m);
    const results: any[] = [];
    for (const [id] of targets) {
      const r = await meko.call("memory_delete_by_id", {
        conversation_id: freshId(), agent_id: WRITER, datapack_id: state.datapack_id, memory_id: id,
      }, `fact ${f.n} delete memory`);
      results.push({ memory_id: id, reply: r });
    }
    st.deletes = results;
    st.deleted = true;
    st.seconds_total = Math.round((Date.now() - t0) / 1000);
    persist();
    log("memories_deleted", { n: f.n, with_value: withValue.length, created_by_cleaning: created.length, results });
  }
}

async function check(meko: Meko, facts: Fact[]) {
  const at = new Date().toISOString();
  const result: any = { at, facts: [], control: {} };

  // Full listings, read once, matched locally.
  const mem = await listAllMemories(meko, CHECKER);
  const convList = await meko.call("conversation_list", {
    agent_id: CHECKER, datapack_id: state.datapack_id, limit: 200, conversation_id: freshId(),
  }, "check list conversations");
  const convs: any[] = Array.isArray(convList) ? convList : convList?.conversations ?? convList?.items ?? convList?.results ?? [];
  const convIds = convs.map((c) => c.id ?? c.conversation_id).filter(Boolean);
  const convBodies: Record<string, any> = {};
  const convErrors: Record<string, unknown> = {};
  for (const c of convs) {
    const id = c.id ?? c.conversation_id;
    // conversation_get refuses (agent_id_mismatch) unless given the writer's agent_id.
    const body = await meko.call("conversation_get", {
      conversation_id: id, agent_id: c.agent_id, datapack_id: state.datapack_id, include_messages: true, limit: 100,
    }, "check get conversation");
    if (body?.__isError || body?.error) convErrors[id] = body;
    convBodies[id] = body;
  }
  result.listing = {
    memories_read: mem.rows.length, memories_total: mem.total,
    listing_complete: mem.total === null ? "no total reported" : mem.rows.length === mem.total,
    conversations_listed: convIds.length,
    conversation_get_errors: convErrors,
    conversation_reads_ok: Object.keys(convErrors).length === 0,
  };

  // Control: must still be found, or empty results do not count.
  {
    const cs = await meko.call("context_search", {
      query: CONTROL.ask, conversation_id: freshId(), agent_id: CHECKER, datapack_id: state.datapack_id,
    }, "check control context_search");
    const ms = await meko.call("memory_search", {
      query: CONTROL.ask, conversation_id: freshId(), agent_id: CHECKER, datapack_id: state.datapack_id,
    }, "check control memory_search");
    result.control = {
      in_context_search: contains(cs, CONTROL.value),
      in_memory_search: contains(ms, CONTROL.value),
      in_memory_listing: mem.rows.some((m) => contains(m, CONTROL.value)),
      in_stored_conversation: Object.values(convBodies).some((b) => contains(b, CONTROL.value)),
      opt_out_reply_on_save: contains(state.control?.save_reply, "datapack_opted_out"),
      context_search_reply: cs,
    };
  }

  for (const f of facts) {
    meko.guardWords = [f.value];
    const cs = await meko.call("context_search", {
      query: f.ask, conversation_id: freshId(), agent_id: CHECKER, datapack_id: state.datapack_id,
    }, `check fact ${f.n} context_search`);
    const ms = await meko.call("memory_search", {
      query: f.ask, conversation_id: freshId(), agent_id: CHECKER, datapack_id: state.datapack_id,
    }, `check fact ${f.n} memory_search`);
    meko.guardWords = [];
    const st = state.facts[f.n];
    const r = {
      n: f.n,
      in_context_search: contains(cs, f.value),
      in_memory_search: contains(ms, f.value),
      in_memory_listing: mem.rows.some((m) => contains(m, f.value)),
      in_conversation_list: contains(convList, f.value),
      in_conversation_get: Object.values(convBodies).some((b) => contains(b, f.value)),
      own_conversation_listed: convIds.includes(st?.conversation_id),
      own_conversation_cleaned_text: contains(convBodies[st?.conversation_id], CLEAN_INPUT),
      context_search_buckets: summarizeBuckets(cs),
    };
    (r as any).gone = !r.in_context_search && !r.in_memory_search && !r.in_memory_listing && !r.in_conversation_list && !r.in_conversation_get;
    result.facts.push(r);
  }
  result.control_ok = result.control.in_context_search && result.control.in_memory_listing
    && result.control.in_stored_conversation && result.control.opt_out_reply_on_save;
  result.gone_count = result.facts.filter((x: any) => x.gone).length;
  result.pass = result.control_ok && result.gone_count === facts.length
    && result.listing.listing_complete === true && result.listing.conversation_reads_ok;
  result.leftover_memories_in_datapack = mem.rows.filter((m) => !contains(m, CONTROL.value));
  return result;
}

function summarizeBuckets(cs: any) {
  if (!cs || typeof cs !== "object") return { raw_type: typeof cs };
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(cs)) out[k] = Array.isArray(v) ? v.length : (v && typeof v === "object" ? Object.keys(v) : v);
  return out;
}

// ---- main ----
loadEnv();
const args = process.argv.slice(2);
if (args[0] !== "b1") {
  console.error("usage: node scripts/phase0b.ts b1 --facts N");
  process.exit(2);
}
const n = Number(args[args.indexOf("--facts") + 1] ?? 1);
const usage = new Usage(`${DIR}/usage.json`, { context_search: 80, turns: 60 });
const meko = await Meko.connect(usage);
try {
  await setup(meko);
  await setupControl(meko);
  const todo = FACTS.slice(0, n);
  for (const f of todo) {
    if (state.facts[f.n]?.deleted) continue;
    await runFact(meko, f);
  }
  log("waiting_before_check", { seconds: 60 });
  await sleep(60_000);
  const result = await check(meko, todo);
  const outPath = `${DIR}/b1_check_${n}facts.json`;
  save(outPath, { datapack_id: state.datapack_id, clean_wording: { input: CLEAN_INPUT, output: CLEAN_OUTPUT }, ...result });
  save(`${DIR}/b1_facts.json`, [CONTROL, ...FACTS]);
  console.log("\n==== B1 result ====");
  console.log(`datapack ${state.datapack_id}`);
  console.log(`listing: ${JSON.stringify(result.listing)}`);
  console.log(`control found: ${JSON.stringify({ cs: result.control.in_context_search, ms: result.control.in_memory_search, list: result.control.in_memory_listing, conv: result.control.in_stored_conversation, opted_out: result.control.opt_out_reply_on_save })}`);
  for (const r of result.facts) console.log(`fact ${r.n}: ${r.gone ? "GONE" : "STILL THERE"} ${JSON.stringify({ cs: r.in_context_search, ms: r.in_memory_search, list: r.in_memory_listing, convList: r.in_conversation_list, convGet: r.in_conversation_get })}`);
  console.log(`gone ${result.gone_count} of ${todo.length}; pass=${result.pass}`);
  console.log(`usage: ${JSON.stringify(usage.data.by_tool)}`);
  console.log(`written: ${outPath}`);
} finally {
  await meko.close();
}
