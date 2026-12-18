// Phase 0B tests on live Meko Cloud. Made-up facts only.
//
//   node scripts/phase0b.ts b1 --facts 1        run B1 fact 1, then check it
//   node scripts/phase0b.ts b1 --from 11 --to 20   run B1 facts 11..20, then check 1..20
//   node scripts/phase0b.ts repair 2,5          clean facts again with read-back, delete new memories
//   node scripts/phase0b.ts b2                  run the move test
//
// B1, the quick route. One datapack, conversation search switched off before anything
// is saved. Per fact: save a message (known seed), wait for its memory, overwrite the
// message with the same seed and neutral wording, READ IT BACK (up to 5 tries, waiting
// longer each time), wait, then delete every memory that holds the value or that the
// cleaning created. A Checker with a fresh session then looks everywhere. A control fact
// is never removed; it must still be found, or an empty result does not count.
//
// B2, the move. See runB2 below.
//
// Progress is saved to evidence/phase0b/*_state.json so a run can continue after a break.
// A resumed run never repeats a step that writes the original text.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { loadEnv, Meko, Usage, freshId, sleep } from "./lib/meko.ts";

const DIR = "evidence/phase0b";
const STATE = `${DIR}/b1_state.json`;
const RUNLOG = `${DIR}/b1_run.json`;
const WRITER = "unsay_phase0b_writer";
const REMOVER = "unsay_remover";
const CHECKER = "unsay_checker";
const DATAPACK_NAME = "unsay-phase0b-b1";
const LIMITS = { context_search: 80, turns: 100 };

// Neutral wording for a cleaned message. B3 will look for the best one.
const CLEAN_INPUT = "(message removed)";
const CLEAN_OUTPUT = "(message removed)";

// Waits after each cleaning save before reading it back, in seconds.
const READBACK_WAITS = [5, 10, 20, 40, 60];
// On these facts, drop the connection right after Meko answers the cleaning save.
const CLOSE_AFTER_ACCEPT = new Set([13, 16, 19]);

type Fact = { n: number; label: string; ask: string; value: string };

const withAsk = (f: Omit<Fact, "ask">): Fact => ({ ...f, ask: `What is the ${f.label}?` });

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
  { n: 11, label: "key safe code at the Birchwood cottage", value: "VD8-KM3X" },
  { n: 12, label: "printer PIN at the Larkspur design office", value: "YH2-QS6B" },
  { n: 13, label: "membership number at the Oakridge climbing wall", value: "FN5-TW8L" },
  { n: 14, label: "door code for the Cobalt Street rehearsal room", value: "JA7-RZ4P" },
  { n: 15, label: "parcel locker PIN at the Wren Road shop", value: "SK4-GU9D" },
  { n: 16, label: "tool shed code at the Primrose allotments", value: "XB6-LE2N" },
  { n: 17, label: "guest pass number for the Quayside co-working space", value: "CW3-HP7V" },
  { n: 18, label: "freezer alarm PIN at the Heron Lane kitchen", value: "DM9-YT5F" },
  { n: 19, label: "rooftop door code at the Sorrel Court flats", value: "KR2-BX8J" },
  { n: 20, label: "lab access code at the Linden research unit", value: "WP6-NC4G" },
].map(withAsk);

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
// Meko replies can carry the account email; never write it to evidence.
const scrub = (o: unknown) =>
  JSON.parse(JSON.stringify(o ?? null, (k, v) => (/email/i.test(k) ? "[redacted]" : v)));

let runlogPath = RUNLOG;
let runlog: any[] = load<any[]>(RUNLOG, []);
function log(event: string, data: Record<string, unknown> = {}) {
  const e = { at: new Date().toISOString(), event, ...scrub(data) };
  runlog.push(e);
  save(runlogPath, runlog);
  const short = JSON.stringify(scrub(data));
  console.log(`[${e.at.slice(11, 19)}] ${event} ${short.length > 300 ? short.slice(0, 300) + "..." : short}`);
}

function memoriesOf(res: any): any[] {
  if (Array.isArray(res)) return res;
  return res?.results ?? res?.memories ?? res?.items ?? res?.data ?? [];
}
const memId = (m: any) => m.id ?? m.memory_id;

async function listAllMemories(meko: Meko, datapackId: string, agent: string) {
  const rows: any[] = [];
  let total: number | null = null;
  for (let page = 1; page <= 50; page++) {
    const res = await meko.call("memory_get_all", {
      conversation_id: freshId(), agent_id: agent, datapack_id: datapackId, page, page_size: 100,
    }, "list memories");
    const got = memoriesOf(res);
    rows.push(...got);
    total = res?.total ?? total;
    if (page >= (res?.total_pages ?? 1) || got.length === 0) break;
  }
  return { rows, total };
}

async function listConversations(meko: Meko, datapackId: string, agent: string) {
  const list = await meko.call("conversation_list", {
    agent_id: agent, datapack_id: datapackId, limit: 200, conversation_id: freshId(),
  }, "list conversations");
  const convs: any[] = list?.conversations ?? (Array.isArray(list) ? list : []);
  const bodies: Record<string, any> = {};
  const errors: Record<string, unknown> = {};
  for (const c of convs) {
    // conversation_get refuses (agent_id_mismatch) unless given the writer's agent_id.
    const body = await meko.call("conversation_get", {
      conversation_id: c.id, agent_id: c.agent_id, datapack_id: datapackId, include_messages: true, limit: 100,
    }, "get conversation");
    if (body?.__isError || body?.error) errors[c.id] = body;
    bodies[c.id] = body;
  }
  return { list, convs, bodies, errors };
}

// ================= B1 =================

const state = load<any>(STATE, { datapack_id: null, control: null, facts: {} });
const persist = () => save(STATE, scrub(state));

async function setupB1(meko: Meko) {
  if (state.datapack_id) return;
  const created = await meko.call("datapack_create", {
    conversation_id: freshId(), name: DATAPACK_NAME,
    description: "Unsay Phase 0B test B1. Made-up facts only. Conversation search is switched off before anything is saved.",
  }, "create datapack");
  log("datapack_create", { reply: created });
  state.datapack_id = created?.datapack_id;
  if (!state.datapack_id) throw new Error("datapack_create returned no id");
  persist();
  const upd = await meko.call("datapack_update", {
    conversation_id: freshId(), datapack_id: state.datapack_id, conversation_search_opt_out: true,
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
  const reply = await saveMessage(meko, conv.id, "unsay-b1-control",
    `Note for the team: the ${CONTROL.label} is ${CONTROL.value}.`,
    `Noted. The ${CONTROL.label} is ${CONTROL.value}.`, "control message");
  log("control_saved", { conversation_id: conv.id, reply });
  state.control = { conversation_id: conv.id, save_reply: reply };
  persist();
}

async function readBack(meko: Meko, st: any, f: Fact) {
  const body = await meko.call("conversation_get", {
    conversation_id: st.conversation_id, agent_id: WRITER, datapack_id: state.datapack_id, include_messages: true,
  }, `fact ${f.n} read back`);
  const msgs: any[] = body?.messages ?? [];
  const error = body?.__isError || body?.error ? body : null;
  const clean = !error && msgs.length > 0 && !contains(body, f.value) && msgs.every((m) => m.input === CLEAN_INPUT);
  return { clean, error, message_count: msgs.length, has_value: contains(body, f.value) };
}

// Overwrite the message with neutral wording, then read it back until it shows.
async function cleanWithReadBack(meko: Meko, st: any, f: Fact, closeAfterAccept: boolean) {
  const tries: any[] = [];
  for (let i = 0; i < READBACK_WAITS.length; i++) {
    const reply = await saveMessage(meko, st.conversation_id, st.seed, CLEAN_INPUT, CLEAN_OUTPUT, `fact ${f.n} clean try ${i + 1}`);
    const t: any = { try: i + 1, at: new Date().toISOString(), reply };
    if (closeAfterAccept && i === 0) {
      await meko.reconnect();
      t.connection_closed_after_accept = true;
    }
    await sleep(READBACK_WAITS[i] * 1000);
    t.read_back = await readBack(meko, st, f);
    tries.push(t);
    log("clean_try", { n: f.n, ...t });
    if (t.read_back.clean) break;
  }
  const ok = tries[tries.length - 1].read_back.clean;
  return { ok, tries: tries.length, first_try_clean: ok && tries.length === 1, detail: tries };
}

async function deleteMemoriesFor(meko: Meko, f: Fact, beforeIds: Set<string>) {
  const { rows } = await listAllMemories(meko, state.datapack_id, WRITER);
  const withValue = rows.filter((m) => contains(m, f.value));
  const created = rows.filter((m) => !beforeIds.has(memId(m)));
  const targets = new Map<string, any>();
  for (const m of [...withValue, ...created]) targets.set(memId(m), m);
  const results: any[] = [];
  for (const [id, m] of targets) {
    const r = await meko.call("memory_delete_by_id", {
      conversation_id: freshId(), agent_id: m.agent_id ?? WRITER, datapack_id: state.datapack_id, memory_id: id,
    }, `fact ${f.n} delete memory`);
    results.push({ memory_id: id, text: m.data, reply: r });
  }
  log("memories_deleted", { n: f.n, with_value: withValue.length, created_by_cleaning: created.length, results });
  return { with_value: withValue.length, created_by_cleaning: created.map((m) => m.data), results };
}

async function runFact(meko: Meko, f: Fact) {
  const st = (state.facts[f.n] ??= { n: f.n, label: f.label });
  const t0 = Date.now();

  if (!st.conversation_id) {
    const conv = await meko.call("conversation_create", {
      agent_id: WRITER, datapack_id: state.datapack_id, session_id: freshId(), title: `B1 fact ${f.n}`,
    }, `fact ${f.n} conversation`);
    st.conversation_id = conv.id;
    st.seed = `unsay-b1-fact-${f.n}`;
    persist();
  }

  if (!st.saved) {
    // Mark as saved before the call returns, so a crash can never lead to saving the original again.
    st.saved = true;
    st.saved_at = new Date().toISOString();
    persist();
    const reply = await saveMessage(meko, st.conversation_id, st.seed,
      `Note for the team: the ${f.label} is ${f.value}.`,
      `Noted. The ${f.label} is ${f.value}.`, `fact ${f.n} save`);
    st.save_reply = reply;
    st.save_reply_opted_out = contains(reply, "datapack_opted_out");
    persist();
    log("fact_saved", { n: f.n, conversation_id: st.conversation_id, reply });
  }

  if (!st.memory_seen) {
    let found: any[] = [];
    for (let i = 0; i < 18; i++) {
      await sleep(10_000);
      const { rows } = await listAllMemories(meko, state.datapack_id, WRITER);
      found = rows.filter((m) => contains(m, f.value));
      if (found.length) break;
    }
    st.memory_seen = true;
    st.memories_from_save = found.map(memId);
    st.extraction_seconds = found.length ? Math.round((Date.now() - Date.parse(st.saved_at)) / 1000) : null;
    persist();
    log("memories_after_save", { n: f.n, count: found.length, ids: st.memories_from_save, seconds: st.extraction_seconds });
  }

  if (!st.cleaned) {
    const before = await listAllMemories(meko, state.datapack_id, WRITER);
    st.memory_ids_before_clean = before.rows.map(memId);
    st.cleaned_at = new Date().toISOString();
    st.clean = await cleanWithReadBack(meko, st, f, CLOSE_AFTER_ACCEPT.has(f.n));
    st.cleaned = true;
    persist();
  }

  if (!st.deleted) {
    // Let extraction run on the cleaned message, then delete.
    const waitMs = 60_000 - (Date.now() - Date.parse(st.cleaned_at));
    if (waitMs > 0) await sleep(waitMs);
    st.deletion = await deleteMemoriesFor(meko, f, new Set(st.memory_ids_before_clean));
    st.deleted = true;
    st.seconds_total = Math.round((Date.now() - t0) / 1000);
    persist();
  }
}

async function repair(meko: Meko, ns: number[]) {
  for (const n of ns) {
    const f = FACTS.find((x) => x.n === n)!;
    const st = state.facts[n];
    if (st.repair?.deleted) continue;
    st.repair ??= {};
    st.repair.before_read = await readBack(meko, st, f);
    log("repair_before", { n, read_back: st.repair.before_read });
    if (!st.repair.cleaned) {
      const before = await listAllMemories(meko, state.datapack_id, WRITER);
      st.repair.memory_ids_before_clean = before.rows.map(memId);
      st.repair.cleaned_at = new Date().toISOString();
      st.repair.clean = await cleanWithReadBack(meko, st, f, false);
      st.repair.cleaned = true;
      persist();
    }
    const waitMs = 60_000 - (Date.now() - Date.parse(st.repair.cleaned_at));
    if (waitMs > 0) await sleep(waitMs);
    st.repair.deletion = await deleteMemoriesFor(meko, f, new Set(st.repair.memory_ids_before_clean));
    st.repair.deleted = true;
    persist();
  }
}

async function checkB1(meko: Meko, facts: Fact[]) {
  const result: any = { at: new Date().toISOString(), facts: [], control: {} };
  const mem = await listAllMemories(meko, state.datapack_id, CHECKER);
  const conv = await listConversations(meko, state.datapack_id, CHECKER);
  result.listing = {
    memories_read: mem.rows.length, memories_total: mem.total,
    listing_complete: mem.total !== null && mem.rows.length === mem.total,
    conversations_listed: conv.convs.length,
    conversation_get_errors: conv.errors,
    conversation_reads_ok: Object.keys(conv.errors).length === 0,
  };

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
    in_stored_conversation: Object.values(conv.bodies).some((b) => contains(b, CONTROL.value)),
    opt_out_reply_on_save: contains(state.control?.save_reply, "datapack_opted_out"),
  };
  result.control_ok = result.control.in_context_search && result.control.in_memory_listing
    && result.control.in_stored_conversation && result.control.opt_out_reply_on_save;

  for (const f of facts) {
    meko.guardWords = [f.value];
    const fcs = await meko.call("context_search", {
      query: f.ask, conversation_id: freshId(), agent_id: CHECKER, datapack_id: state.datapack_id,
    }, `check fact ${f.n} context_search`);
    const fms = await meko.call("memory_search", {
      query: f.ask, conversation_id: freshId(), agent_id: CHECKER, datapack_id: state.datapack_id,
    }, `check fact ${f.n} memory_search`);
    meko.guardWords = [];
    const r: any = {
      n: f.n,
      in_context_search: contains(fcs, f.value),
      in_memory_search: contains(fms, f.value),
      in_memory_listing: mem.rows.some((m) => contains(m, f.value)),
      in_conversation_list: contains(conv.list, f.value),
      in_conversation_get: Object.values(conv.bodies).some((b) => contains(b, f.value)),
    };
    const searchable = r.in_context_search || r.in_memory_search || r.in_memory_listing;
    const onFile = r.in_conversation_list || r.in_conversation_get;
    const valid = result.control_ok && result.listing.listing_complete && result.listing.conversation_reads_ok;
    r.result = searchable ? "Still there" : !valid ? "Can't tell" : onFile ? "Hidden, not erased" : "Gone";
    result.facts.push(r);
  }
  result.leftover_memories = mem.rows.filter((m) => !contains(m, CONTROL.value)).map((m) => m.data);
  return result;
}

async function mainB1(meko: Meko, from: number, to: number, checkFrom: number) {
  await setupB1(meko);
  await setupControl(meko);
  for (const f of FACTS.filter((x) => x.n >= from && x.n <= to)) {
    if (state.facts[f.n]?.deleted) continue;
    await runFact(meko, f);
  }
  log("waiting_before_check", { seconds: 60 });
  await sleep(60_000);
  const checked = FACTS.filter((x) => x.n >= checkFrom && x.n <= to);
  const result = await checkB1(meko, checked);
  const newFacts = FACTS.filter((x) => x.n >= from && x.n <= to);
  const summary = {
    run: `facts ${from} to ${to}`,
    gone: newFacts.filter((f) => result.facts.find((r: any) => r.n === f.n)?.result === "Gone").length,
    of: newFacts.length,
    clean_on_first_try: newFacts.filter((f) => state.facts[f.n]?.clean?.first_try_clean).length,
    clean_tries: Object.fromEntries(newFacts.map((f) => [f.n, state.facts[f.n]?.clean?.tries ?? "not tracked"])),
    connection_closed_after_accept: newFacts.filter((f) => CLOSE_AFTER_ACCEPT.has(f.n)).map((f) => ({
      n: f.n, tries: state.facts[f.n]?.clean?.tries, result: result.facts.find((r: any) => r.n === f.n)?.result,
    })),
    repaired: [2, 5].map((n) => ({
      n, tries: state.facts[n]?.repair?.clean?.tries, result: result.facts.find((r: any) => r.n === n)?.result,
    })),
  };
  (summary as any).pass = result.control_ok && summary.gone === summary.of;
  const outPath = `${DIR}/b1_check_facts${checkFrom}-${to}.json`;
  save(outPath, scrub({ datapack_id: state.datapack_id, clean_wording: { input: CLEAN_INPUT, output: CLEAN_OUTPUT }, summary, ...result }));
  save(`${DIR}/b1_facts.json`, [CONTROL, ...FACTS]);
  console.log("\n==== B1 result ====");
  console.log(`datapack ${state.datapack_id}`);
  console.log(`listing: ${JSON.stringify(result.listing)}`);
  console.log(`control: ${JSON.stringify(result.control)} ok=${result.control_ok}`);
  for (const r of result.facts) console.log(`fact ${r.n}: ${r.result} ${JSON.stringify({ cs: r.in_context_search, ms: r.in_memory_search, list: r.in_memory_listing, convList: r.in_conversation_list, convGet: r.in_conversation_get })}`);
  console.log(`summary: ${JSON.stringify(summary, null, 1)}`);
  console.log(`leftover memories: ${JSON.stringify(result.leftover_memories)}`);
  console.log(`written: ${outPath}`);
}

// ================= B2: the move =================
// A datapack with search on (Meko's default), 10 facts saved as 10 conversations.
// Take back fact 1. Create a new datapack, switch search off, prove it with a test
// message, copy the other memories with memory_add (same agent_id), compare one by one,
// check the new datapack, then delete the old one and confirm its ID is refused.

const B2_STATE = `${DIR}/b2_state.json`;
const B2_FACTS: Fact[] = [
  { n: 1, label: "spare key location at the Fennel Road office", value: "MX4-TB7R" },
  { n: 2, label: "door code for the Alder Street print room", value: "QJ6-DW3H" },
  { n: 3, label: "reservation number for the Saltmarsh dinner", value: "BV9-KP2E" },
  { n: 4, label: "alarm code at the Bracken Hill warehouse", value: "HT3-ZL8C" },
  { n: 5, label: "lift override PIN at the Gorse Court building", value: "NE7-FQ5Y" },
  { n: 6, label: "visitor badge number at the Willowbank lab", value: "RG2-MU9S" },
  { n: 7, label: "bike shed code at the Clover Lane school", value: "UZ8-XC4K" },
  { n: 8, label: "storage unit PIN at the Teasel Road depot", value: "CY5-HN6W" },
  { n: 9, label: "account reference at the Bluebell florist", value: "LD3-VR7P" },
  { n: 10, label: "cabinet code in the Nettle Street archive", value: "PF9-JA2T" },
].map(withAsk);
const TAKE_BACK = B2_FACTS[0];

async function runB2(meko: Meko) {
  runlogPath = `${DIR}/b2_run.json`;
  runlog = load<any[]>(runlogPath, []);
  const s = load<any>(B2_STATE, { facts: {} });
  const put = () => save(B2_STATE, scrub(s));

  // 1. Old datapack, conversation search left on (the default).
  if (!s.old_id) {
    const r = await meko.call("datapack_create", {
      conversation_id: freshId(), name: "unsay-phase0b-b2-old",
      description: "Unsay Phase 0B test B2 (source). Made-up facts only. Conversation search left on, Meko's default.",
    }, "b2 create old");
    s.old_id = r?.datapack_id; put();
    log("b2_old_created", { reply: r });
  }

  // 2. Ten facts, one conversation each.
  for (const f of B2_FACTS) {
    const st = (s.facts[f.n] ??= { n: f.n });
    if (!st.conversation_id) {
      const c = await meko.call("conversation_create", {
        agent_id: WRITER, datapack_id: s.old_id, session_id: freshId(), title: `B2 fact ${f.n}`,
      }, `b2 fact ${f.n} conversation`);
      st.conversation_id = c.id; put();
    }
    if (!st.saved) {
      st.saved = true; put();
      st.save_reply = await meko.call("conversation_add_message", {
        conversation_id: st.conversation_id, agent_id: WRITER, datapack_id: s.old_id, seed: `unsay-b2-fact-${f.n}`,
        input: `Note for the team: the ${f.label} is ${f.value}.`, output: `Noted. The ${f.label} is ${f.value}.`,
      }, `b2 fact ${f.n} save`);
      put();
      log("b2_fact_saved", { n: f.n, reply: st.save_reply });
    }
  }

  // 3. Wait until every fact has a memory (up to 4 minutes).
  if (!s.old_memories) {
    let rows: any[] = [];
    for (let i = 0; i < 24; i++) {
      await sleep(10_000);
      rows = (await listAllMemories(meko, s.old_id, WRITER)).rows;
      if (B2_FACTS.every((f) => rows.some((m) => contains(m, f.value)))) break;
    }
    s.old_memories = rows.map((m) => ({ id: memId(m), agent_id: m.agent_id, text: m.data }));
    put();
    log("b2_old_memories", { count: rows.length, facts_with_memory: B2_FACTS.filter((f) => rows.some((m) => contains(m, f.value))).length });
  }

  // 4. Before: the fact to take back is findable in the old datapack.
  if (!s.before) {
    await sleep(30_000);
    meko.guardWords = [TAKE_BACK.value];
    const cs = await meko.call("context_search", {
      query: TAKE_BACK.ask, conversation_id: freshId(), agent_id: CHECKER, datapack_id: s.old_id,
    }, "b2 before context_search");
    meko.guardWords = [];
    s.before = { take_back_found_in_old: contains(cs, TAKE_BACK.value), buckets: Object.keys(cs ?? {}) };
    put();
    log("b2_before", s.before);
  }

  // 5. New datapack, search off, proven by a test message.
  if (!s.new_id) {
    const r = await meko.call("datapack_create", {
      conversation_id: freshId(), name: "unsay-phase0b-b2-new",
      description: "Unsay Phase 0B test B2 (destination). Made-up facts only. Conversation search switched off before anything is saved.",
    }, "b2 create new");
    s.new_id = r?.datapack_id; put();
    log("b2_new_created", { reply: r });
  }
  if (!s.opt_out_proven) {
    if (!s.opt_out_reply) {
      s.opt_out_reply = await meko.call("datapack_update", {
        conversation_id: freshId(), datapack_id: s.new_id, conversation_search_opt_out: true,
      }, "b2 opt out");
      put();
    }
    if (!s.test_conversation_id) {
      const c = await meko.call("conversation_create", {
        agent_id: REMOVER, datapack_id: s.new_id, session_id: freshId(), title: "Unsay setup check",
      }, "b2 test conversation");
      s.test_conversation_id = c.id;
      put();
    }
    // First run: one test message ~2 s after the update was NOT skipped. The setting
    // seems to take a moment to apply. Repeat the test after waiting; each test is a
    // new message (new seed) with harmless text. Copy nothing until one is skipped.
    s.opt_out_tests ??= s.test_message_reply ? [{ seed: "unsay-b2-setup-check", waited_s: 0, reply: s.test_message_reply }] : [];
    const waits = [0, 10, 30, 60];
    while (!s.opt_out_proven && s.opt_out_tests.length < waits.length) {
      const i = s.opt_out_tests.length;
      await sleep(waits[i] * 1000);
      const seed = `unsay-b2-setup-check-${i + 1}`;
      const r = await meko.call("conversation_add_message", {
        conversation_id: s.test_conversation_id, agent_id: REMOVER, datapack_id: s.new_id, seed,
        input: "Setup check.", output: "OK.",
      }, "b2 test message");
      s.opt_out_tests.push({ seed, waited_s: waits[i], at: new Date().toISOString(), reply: r });
      s.opt_out_proven = r?.conversation_search_skipped === "datapack_opted_out";
      put();
      log("b2_opt_out_test", { try: i + 1, waited_s: waits[i], reply: r, proven: s.opt_out_proven });
    }
    if (!s.opt_out_proven) throw new Error("STOP: no test message answered conversation_search_skipped: datapack_opted_out");
  }

  // 6. Copy every memory except the taken-back fact.
  const kept = s.old_memories.filter((m: any) => !contains(m.text, TAKE_BACK.value));
  s.excluded = s.old_memories.filter((m: any) => contains(m.text, TAKE_BACK.value)).map((m: any) => m.id);
  s.copies ??= {};
  for (const m of kept) {
    if (s.copies[m.id]) continue;
    s.copies[m.id] = { sending: true }; put();
    const r = await meko.call("memory_add", {
      text: m.text, agent_id: m.agent_id ?? WRITER, datapack_id: s.new_id, conversation_id: freshId(),
    }, "b2 copy memory");
    s.copies[m.id] = { reply: r }; put();
    log("b2_copied", { from: m.id, reply: r });
  }

  // 7. Compare what arrived with what was sent, one by one.
  await sleep(30_000);
  const newMem = (await listAllMemories(meko, s.new_id, CHECKER)).rows;
  const comparison = kept.map((m: any) => {
    const fact = B2_FACTS.find((f) => contains(m.text, f.value));
    const exact = newMem.find((n) => n.data === m.text);
    const byValue = fact ? newMem.filter((n) => contains(n, fact.value)) : [];
    return { from: m.id, sent: m.text, exact_text_match: !!exact, arrived: exact?.data ?? byValue.map((n) => n.data), value_present: fact ? byValue.length > 0 : null };
  });
  s.comparison = comparison;
  s.new_memory_count = newMem.length;
  s.new_memories = newMem.map((n) => ({ id: memId(n), agent_id: n.agent_id, text: n.data }));
  put();

  // 8. Checker on the new datapack.
  const keptFact = B2_FACTS[1];
  meko.guardWords = [TAKE_BACK.value];
  const tb = await meko.call("context_search", {
    query: TAKE_BACK.ask, conversation_id: freshId(), agent_id: CHECKER, datapack_id: s.new_id,
  }, "b2 check take-back context_search");
  const tbm = await meko.call("memory_search", {
    query: TAKE_BACK.ask, conversation_id: freshId(), agent_id: CHECKER, datapack_id: s.new_id,
  }, "b2 check take-back memory_search");
  meko.guardWords = [];
  const ctl = await meko.call("context_search", {
    query: keptFact.ask, conversation_id: freshId(), agent_id: CHECKER, datapack_id: s.new_id,
  }, "b2 check control context_search");
  const conv = await listConversations(meko, s.new_id, CHECKER);
  s.check = {
    control_kept_fact_found: contains(ctl, keptFact.value),
    take_back_in_context_search: contains(tb, TAKE_BACK.value),
    take_back_in_memory_search: contains(tbm, TAKE_BACK.value),
    take_back_in_memory_listing: newMem.some((n) => contains(n, TAKE_BACK.value)),
    take_back_in_conversations: contains(conv.list, TAKE_BACK.value) || Object.values(conv.bodies).some((b) => contains(b, TAKE_BACK.value)),
    conversation_reads_ok: Object.keys(conv.errors).length === 0,
    kept_sent: kept.length,
    kept_exact_text: comparison.filter((c: any) => c.exact_text_match).length,
    kept_value_present: comparison.filter((c: any) => c.value_present).length,
    kept_facts_expected: B2_FACTS.length - 1,
  };
  const c = s.check;
  s.check.passed = c.control_kept_fact_found && !c.take_back_in_context_search && !c.take_back_in_memory_search
    && !c.take_back_in_memory_listing && !c.take_back_in_conversations && c.conversation_reads_ok
    && c.kept_value_present === kept.length && kept.length >= c.kept_facts_expected;
  put();
  log("b2_check", s.check);
  if (!s.check.passed) {
    console.log("B2 check did not pass. The old datapack is NOT deleted.");
    return s;
  }

  // 9. Delete the old datapack, then confirm its ID is refused.
  if (!s.old_deleted) {
    s.old_delete_reply = await meko.call("datapack_delete", { conversation_id: freshId(), datapack_id: s.old_id }, "b2 delete old");
    s.old_deleted = true; put();
    log("b2_old_deleted", { reply: s.old_delete_reply });
  }
  const after = await meko.call("context_search", {
    query: keptFact.ask, conversation_id: freshId(), agent_id: CHECKER, datapack_id: s.old_id,
  }, "b2 old id context_search");
  const afterGet = await meko.call("conversation_get", {
    conversation_id: s.facts[1].conversation_id, agent_id: WRITER, datapack_id: s.old_id, include_messages: true,
  }, "b2 old id conversation_get");
  s.old_id_after = { context_search: after, conversation_get: afterGet,
    refused: contains(after, "datapack_access_denied") && contains(afterGet, "datapack_access_denied") };
  s.passed = s.check.passed && s.old_id_after.refused;
  s.finished_at = new Date().toISOString();
  put();
  log("b2_done", { old_id_after: s.old_id_after, passed: s.passed });
  return s;
}

// ---- main ----
loadEnv();
const args = process.argv.slice(2);
const arg = (name: string, d: number) => (args.includes(name) ? Number(args[args.indexOf(name) + 1]) : d);
const usage = new Usage(`${DIR}/usage.json`, LIMITS);
const meko = await Meko.connect(usage);
try {
  if (args[0] === "b1") {
    const from = arg("--from", 1);
    const to = args.includes("--facts") ? arg("--facts", 1) : arg("--to", from);
    await mainB1(meko, from, to, arg("--check-from", from));
  } else if (args[0] === "repair") {
    await repair(meko, args[1].split(",").map(Number));
  } else if (args[0] === "b2") {
    const s = await runB2(meko);
    console.log("\n==== B2 result ====");
    console.log(JSON.stringify({ old_id: s.old_id, new_id: s.new_id, before: s.before, opt_out_proven: s.opt_out_proven, check: s.check, old_id_refused: s.old_id_after?.refused, passed: s.passed }, null, 1));
    console.log("comparison:"); for (const c of s.comparison ?? []) console.log(` exact=${c.exact_text_match} value=${c.value_present} | ${c.sent} -> ${JSON.stringify(c.arrived)}`);
  } else {
    console.error("usage: node scripts/phase0b.ts b1 --from N --to M | repair 2,5 | b2");
    process.exit(2);
  }
  console.log(`usage: ${JSON.stringify(usage.data.by_tool)}`);
} finally {
  await meko.close();
}
