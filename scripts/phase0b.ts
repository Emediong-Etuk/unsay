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
    // (Short-message tests from the first two runs are kept in s.opt_out_tests; none was skipped.)
    // Gate, agreed 18 Dec: all three must hold before anything is copied.
    //  1. datapack_describe reports conversation_search_opt_out: true
    //  2. a harmless full-sentence test message answers conversation_search_skipped: datapack_opted_out
    //  3. a fresh-session context_search, conversations only, does not return that message
    // Then any memory the test message created is deleted, so it is not counted.
    s.gate ??= {};
    const g = s.gate;
    const PHRASE = "amber lantern seven";
    if (g.describe_opt_out === undefined) {
      const d = await meko.call("datapack_describe", { conversation_id: freshId(), datapack_id: s.new_id }, "b2 gate describe");
      g.describe_opt_out = d?.conversation_search_opt_out === true;
      put(); log("b2_gate_describe", { conversation_search_opt_out: d?.conversation_search_opt_out });
    }
    if (!g.test_sent) {
      g.test_sent = true; put();
      const r = await meko.call("conversation_add_message", {
        conversation_id: s.test_conversation_id, agent_id: REMOVER, datapack_id: s.new_id, seed: "unsay-b2-setup-check-full",
        input: `Setup note for Unsay: the check phrase for this new datapack is ${PHRASE}.`,
        output: `Noted. The check phrase for this new datapack is ${PHRASE}.`,
      }, "b2 gate test message");
      g.test_reply = r;
      g.test_skipped = r?.conversation_search_skipped === "datapack_opted_out";
      g.test_sent_at = new Date().toISOString();
      put(); log("b2_gate_test_message", { reply: r, skipped: g.test_skipped });
    }
    if (g.search_returned_test === undefined) {
      const waitMs = 30_000 - (Date.now() - Date.parse(g.test_sent_at));
      if (waitMs > 0) await sleep(waitMs);
      const cs = await meko.call("context_search", {
        query: "What is the check phrase for this new datapack?", conversation_id: freshId(), agent_id: CHECKER,
        datapack_id: s.new_id, force_source: "conversation",
      }, "b2 gate conversation search");
      g.search_returned_test = contains(cs, PHRASE);
      g.search_reply = cs;
      put(); log("b2_gate_search", { returned_test_message: g.search_returned_test });
    }
    if (!g.memories_cleared) {
      // Wait for extraction, then delete every memory in the new datapack: nothing has been copied yet,
      // so any memory here came from a test message.
      await sleep(20_000);
      const rows = (await listAllMemories(meko, s.new_id, REMOVER)).rows;
      g.test_memories_deleted = [];
      for (const m of rows) {
        const r = await meko.call("memory_delete_by_id", {
          conversation_id: freshId(), agent_id: m.agent_id, datapack_id: s.new_id, memory_id: memId(m),
        }, "b2 gate delete test memory");
        g.test_memories_deleted.push({ id: memId(m), text: m.data, reply: r });
      }
      const after = await listAllMemories(meko, s.new_id, REMOVER);
      g.memories_after_clear = after.total ?? after.rows.length;
      g.memories_cleared = g.memories_after_clear === 0;
      put(); log("b2_gate_memories_cleared", { deleted: g.test_memories_deleted, remaining: g.memories_after_clear });
    }
    s.opt_out_proven = g.describe_opt_out && g.test_skipped && !g.search_returned_test && g.memories_cleared;
    put();
    log("b2_gate", { describe_opt_out: g.describe_opt_out, test_skipped: g.test_skipped, search_returned_test: g.search_returned_test, memories_cleared: g.memories_cleared, proven: s.opt_out_proven });
    if (!s.opt_out_proven) throw new Error("STOP: opt-out gate failed; nothing copied");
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

// ================= B8: delete the conversation, search off =================
// In unsay-phase0b-b1 (search off): save 1 fact, delete its conversation with
// conversation_delete and delete its memory. Then check conversation_list and
// conversation_get every 30 minutes for up to 4 hours. If the stored copy goes,
// messages without a known seed can also reach Gone, after a wait.

const B8_STATE = `${DIR}/b8_state.json`;
const B8_FACT = withAsk({ n: 1, label: "spare fob number at the Juniper Yard garage", value: "TS4-MB8Q" });
const B8_EVERY_MIN = 30;
const B8_MAX_MIN = 240;

async function b8Check(meko: Meko, s: any) {
  const list = await meko.call("conversation_list", {
    agent_id: CHECKER, datapack_id: state.datapack_id, limit: 200, conversation_id: freshId(),
  }, "b8 list conversations");
  const convs: any[] = list?.conversations ?? [];
  const get = await meko.call("conversation_get", {
    conversation_id: s.conversation_id, agent_id: WRITER, datapack_id: state.datapack_id, include_messages: true,
  }, "b8 get conversation");
  const mem = await listAllMemories(meko, state.datapack_id, CHECKER);
  const c = {
    at: new Date().toISOString(),
    minutes_after_delete: Math.round((Date.now() - Date.parse(s.conversation_deleted_at)) / 60000),
    listed: convs.some((x) => x.id === s.conversation_id),
    value_in_list: contains(list, B8_FACT.value),
    get_reply: contains(get, B8_FACT.value) ? { returned_value: true, message_count: get?.messages?.length } : get,
    value_in_get: contains(get, B8_FACT.value),
    value_in_memories: mem.rows.some((m) => contains(m, B8_FACT.value)),
  };
  (c as any).stored_copy_gone = !c.listed && !c.value_in_list && !c.value_in_get && !c.value_in_memories;
  return c;
}

async function runB8(meko: Meko) {
  runlogPath = `${DIR}/b8_run.json`;
  runlog = load<any[]>(runlogPath, []);
  const s = load<any>(B8_STATE, { checks: [] });
  const put = () => save(B8_STATE, scrub(s));
  s.datapack_id = state.datapack_id;

  if (!s.conversation_id) {
    const c = await meko.call("conversation_create", {
      agent_id: WRITER, datapack_id: state.datapack_id, session_id: freshId(), title: "B8 fact",
    }, "b8 conversation");
    s.conversation_id = c.id; put();
  }
  if (!s.saved) {
    // First run: the save right after conversation_create answered not_found and stored
    // nothing. Retry only while Meko answers with an error (seed is fixed, so it is safe).
    s.save_attempts ??= [];
    for (let i = 0; i < 5 && !s.saved; i++) {
      if (i > 0) await sleep(5000 * i);
      const r = await meko.call("conversation_add_message", {
        conversation_id: s.conversation_id, agent_id: WRITER, datapack_id: state.datapack_id, seed: "unsay-b8-fact-1",
        input: `Note for the team: the ${B8_FACT.label} is ${B8_FACT.value}.`, output: `Noted. The ${B8_FACT.label} is ${B8_FACT.value}.`,
      }, "b8 save");
      s.save_attempts.push({ at: new Date().toISOString(), reply: r });
      if (r?.status === "accepted") { s.saved = true; s.saved_at = new Date().toISOString(); s.save_reply = r; }
      put(); log("b8_save_attempt", { try: i + 1, reply: r });
    }
    if (!s.saved) throw new Error("STOP: B8 save failed 5 times");
  }
  if (!s.memory_seen) {
    let found: any[] = [];
    for (let i = 0; i < 18 && !found.length; i++) {
      await sleep(10_000);
      found = (await listAllMemories(meko, state.datapack_id, WRITER)).rows.filter((m) => contains(m, B8_FACT.value));
    }
    s.memory_seen = true; s.memories = found.map((m) => ({ id: memId(m), agent_id: m.agent_id })); put();
    log("b8_memories", { count: found.length });
  }
  if (!s.conversation_deleted) {
    s.conversation_delete_reply = await meko.call("conversation_delete", {
      conversation_id: s.conversation_id, agent_id: WRITER, datapack_id: state.datapack_id,
    }, "b8 conversation_delete");
    s.conversation_deleted = true; s.conversation_deleted_at = new Date().toISOString(); put();
    log("b8_conversation_deleted", { reply: s.conversation_delete_reply });
  }
  if (!s.memory_deleted) {
    s.memory_delete_replies = [];
    for (const m of s.memories) {
      s.memory_delete_replies.push(await meko.call("memory_delete_by_id", {
        conversation_id: freshId(), agent_id: m.agent_id ?? WRITER, datapack_id: state.datapack_id, memory_id: m.id,
      }, "b8 delete memory"));
    }
    s.memory_deleted = true; put();
    log("b8_memory_deleted", { replies: s.memory_delete_replies });
  }
  // Checks: right away, then every 30 minutes, up to 4 hours. Stops early once the stored copy is gone.
  while (!s.done) {
    const due = Date.parse(s.conversation_deleted_at) + s.checks.length * B8_EVERY_MIN * 60_000;
    if (Date.now() < due) await sleep(due - Date.now());
    const c = await b8Check(meko, s);
    s.checks.push(c); put();
    log("b8_check", c);
    if (c.stored_copy_gone || c.minutes_after_delete >= B8_MAX_MIN) {
      s.done = true;
      s.result = c.stored_copy_gone ? `stored copy gone by ${c.minutes_after_delete} min` : `stored copy still there after ${c.minutes_after_delete} min`;
      put(); log("b8_done", { result: s.result });
    }
  }
}

// ================= B8 repeat: 3 more facts, every 15 minutes, up to 2 hours =================
// Same steps as B8, in unsay-phase0b-b1 (search off), for 3 new made-up facts at once.
// Uses no searches: conversation_list, conversation_get and the memory list only.

const B8X_STATE = `${DIR}/b8x_state.json`;
const B8X_FACTS = [
  withAsk({ n: 2, label: "side door code at the Fernhill bakery", value: "GV7-KD3S" }),
  withAsk({ n: 3, label: "storage cage number at the Mallow Street car park", value: "PL4-WC9H" }),
  withAsk({ n: 4, label: "visitor badge PIN at the Calder Row workshop", value: "NE8-TJ2Y" }),
];
const B8X_EVERY_MIN = 15;
const B8X_MAX_MIN = 120;

async function runB8x(meko: Meko) {
  runlogPath = `${DIR}/b8x_run.json`;
  runlog = load<any[]>(runlogPath, []);
  const s = load<any>(B8X_STATE, { facts: {} });
  const put = () => save(B8X_STATE, scrub(s));
  s.datapack_id = state.datapack_id;
  const dp = state.datapack_id;

  for (const f of B8X_FACTS) {
    const r = (s.facts[f.n] ??= { n: f.n, checks: [] });
    if (!r.conversation_id) {
      const c = await meko.call("conversation_create", { agent_id: WRITER, datapack_id: dp, session_id: freshId(), title: `B8 repeat fact ${f.n}` }, "b8x conversation");
      r.conversation_id = c.id; put();
    }
    if (!r.saved) {
      // B8's first save right after conversation_create answered not_found. Retry only on an error reply (fixed seed, so safe).
      r.save_attempts ??= [];
      const waits = [10, 30, 60, 90, 120];
      for (let i = 0; i < waits.length && !r.saved; i++) {
        await sleep(waits[i] * 1000);
        const rep = await meko.call("conversation_add_message", {
          conversation_id: r.conversation_id, agent_id: WRITER, datapack_id: dp, seed: `unsay-b8x-fact-${f.n}`,
          input: `Note for the team: the ${f.label} is ${f.value}.`, output: `Noted. The ${f.label} is ${f.value}.`,
        }, "b8x save");
        r.save_attempts.push({ at: new Date().toISOString(), reply: rep });
        if (rep?.status === "accepted") { r.saved = true; r.saved_at = new Date().toISOString(); }
        put(); log("b8x_save_attempt", { n: f.n, try: i + 1, reply: rep });
      }
      if (!r.saved) throw new Error(`STOP: B8 repeat fact ${f.n} save failed 5 times`);
    }
  }
  for (const f of B8X_FACTS) {
    const r = s.facts[f.n];
    if (!r.memory_seen) {
      let found: any[] = [];
      for (let i = 0; i < 18 && !found.length; i++) {
        await sleep(10_000);
        found = (await listAllMemories(meko, dp, WRITER)).rows.filter((m) => contains(m, f.value));
      }
      r.memory_seen = true; r.memories = found.map((m) => ({ id: memId(m), agent_id: m.agent_id })); put();
      log("b8x_memories", { n: f.n, count: found.length });
    }
    if (!r.conversation_deleted) {
      r.conversation_delete_reply = await meko.call("conversation_delete", { conversation_id: r.conversation_id, agent_id: WRITER, datapack_id: dp }, "b8x conversation_delete");
      r.conversation_deleted = true; r.conversation_deleted_at = new Date().toISOString(); put();
      log("b8x_conversation_deleted", { n: f.n, reply: r.conversation_delete_reply });
    }
    if (!r.memory_deleted) {
      r.memory_delete_replies = [];
      for (const m of r.memories) {
        r.memory_delete_replies.push(await meko.call("memory_delete_by_id", {
          conversation_id: freshId(), agent_id: m.agent_id ?? WRITER, datapack_id: dp, memory_id: m.id,
        }, "b8x delete memory"));
      }
      r.memory_deleted = true; put();
      log("b8x_memory_deleted", { n: f.n, replies: r.memory_delete_replies });
    }
  }
  // Checks: right away, then every 15 minutes from each fact's delete, up to 2 hours.
  // A fact stops being checked once its stored copy is gone.
  const open = () => B8X_FACTS.filter((f) => !s.facts[f.n].done);
  while (open().length) {
    const dueOf = (f: Fact) => Date.parse(s.facts[f.n].conversation_deleted_at) + s.facts[f.n].checks.length * B8X_EVERY_MIN * 60_000;
    const next = Math.min(...open().map(dueOf));
    if (Date.now() < next) await sleep(next - Date.now());
    const due = open().filter((f) => dueOf(f) <= Date.now() + 1000);
    const list = await meko.call("conversation_list", { agent_id: CHECKER, datapack_id: dp, limit: 200, conversation_id: freshId() }, "b8x list conversations");
    const convs: any[] = list?.conversations ?? [];
    const mem = await listAllMemories(meko, dp, CHECKER);
    for (const f of due) {
      const r = s.facts[f.n];
      const get = await meko.call("conversation_get", { conversation_id: r.conversation_id, agent_id: WRITER, datapack_id: dp, include_messages: true }, "b8x get conversation");
      const c: any = {
        at: new Date().toISOString(),
        minutes_after_delete: Math.round((Date.now() - Date.parse(r.conversation_deleted_at)) / 60000),
        listed: convs.some((x) => x.id === r.conversation_id),
        value_in_list: contains(list, f.value),
        get_reply: contains(get, f.value) ? { returned_value: true, message_count: get?.messages?.length } : get,
        value_in_get: contains(get, f.value),
        value_in_memories: mem.rows.some((m) => contains(m, f.value)),
      };
      c.stored_copy_gone = !c.listed && !c.value_in_list && !c.value_in_get && !c.value_in_memories;
      r.checks.push(c); put();
      log("b8x_check", { n: f.n, ...c });
      if (c.stored_copy_gone || c.minutes_after_delete >= B8X_MAX_MIN) {
        r.done = true;
        r.result = c.stored_copy_gone ? `stored copy gone by ${c.minutes_after_delete} min` : `stored copy still there after ${c.minutes_after_delete} min`;
        put(); log("b8x_done", { n: f.n, result: r.result });
      }
    }
  }
  return s;
}

// ================= B4: promoted memories =================
// In unsay-phase0b-b2-new: promote 2 memories. Try the MCP delete on one, then
// REST DELETE /promoted-memories/{id}. Then search with knowledgebase_search and
// context_search. The second promoted memory is never deleted: it is the control.

async function runB4(meko: Meko) {
  runlogPath = `${DIR}/b4_run.json`;
  runlog = load<any[]>(runlogPath, []);
  const b2 = load<any>(B2_STATE, {});
  if (!b2.passed) throw new Error("B4 runs in the B2 destination datapack after B2 passes.");
  const dp = b2.new_id;
  const s = load<any>(`${DIR}/b4_state.json`, {});
  const put = () => save(`${DIR}/b4_state.json`, scrub(s));
  const [target, control] = [B2_FACTS[1], B2_FACTS[2]];
  s.datapack_id = dp;

  if (!s.promoted) {
    const rows = (await listAllMemories(meko, dp, WRITER)).rows;
    const pick = (f: Fact) => rows.find((m) => contains(m, f.value));
    const t = pick(target), c = pick(control);
    if (!t || !c) throw new Error("B4: memories to promote not found");
    s.picked = { target: { id: memId(t), agent_id: t.agent_id }, control: { id: memId(c), agent_id: c.agent_id } };
    s.promote_reply = await meko.call("memory_promote", {
      conversation_id: freshId(), agent_id: t.agent_id, datapack_id: dp, memory_ids: [memId(t), memId(c)],
    }, "b4 promote");
    s.promoted = true; put();
    log("b4_promoted", { reply: s.promote_reply });
    await sleep(20_000);
  }
  const promotedList = async (label: string) => meko.call("memory_get_all", {
    conversation_id: freshId(), agent_id: CHECKER, datapack_id: dp, promoted: true, page_size: 100,
  }, label);
  if (!s.listed) {
    const p = await promotedList("b4 list promoted");
    const rows = memoriesOf(p);
    s.promoted_rows = rows.map((r: any) => ({ id: memId(r), text: r.data ?? r.memory ?? r.content }));
    s.target_promoted_id = memId(rows.find((r: any) => contains(r, target.value)) ?? {});
    s.private_after_promote = (await listAllMemories(meko, dp, WRITER)).rows.filter((m) => contains(m, target.value) || contains(m, control.value)).length;
    s.listed = true; put();
    log("b4_promoted_list", { rows: s.promoted_rows, private_copies_left: s.private_after_promote });
  }
  if (!s.mcp_delete_tried) {
    s.mcp_delete_reply = await meko.call("memory_delete_by_id", {
      conversation_id: freshId(), agent_id: s.picked.target.agent_id, datapack_id: dp, memory_id: s.target_promoted_id ?? s.picked.target.id,
    }, "b4 mcp delete promoted");
    s.mcp_delete_tried = true; put();
    log("b4_mcp_delete", { reply: s.mcp_delete_reply });
  }
  if (!s.rest_delete_tried) {
    const { rest } = await import("./lib/meko.ts");
    const id = s.target_promoted_id ?? s.picked.target.id;
    s.rest_delete = await rest("DELETE", `/promoted-memories/${id}?datapack_id=${dp}`, meko.usage, "b4 rest delete promoted");
    s.rest_delete_tried = true; put();
    log("b4_rest_delete", { result: s.rest_delete });
    await sleep(30_000);
  }
  if (!s.after) {
    const after: any = { at: new Date().toISOString() };
    for (const [name, f] of [["target", target], ["control", control]] as const) {
      if (name === "target") meko.guardWords = [f.value];
      const kb = await meko.call("knowledgebase_search", { query: f.ask, conversation_id: freshId(), agent_id: CHECKER, datapack_id: dp }, `b4 kb search ${name}`);
      const cs = await meko.call("context_search", { query: f.ask, conversation_id: freshId(), agent_id: CHECKER, datapack_id: dp }, `b4 context_search ${name}`);
      meko.guardWords = [];
      after[name] = {
        in_knowledgebase_search: contains(kb, f.value), knowledgebase_search_error: kb?.__isError || kb?.error ? kb : null,
        in_context_search: contains(cs, f.value), context_search_buckets_with_value: Object.entries(cs ?? {}).filter(([, v]) => contains(v, f.value)).map(([k]) => k),
      };
    }
    const p = await promotedList("b4 list promoted after");
    after.promoted_listing_raw = p;
    after.promoted_listing = memoriesOf(p).map((r: any) => ({ id: memId(r), has_target: contains(r, target.value), has_control: contains(r, control.value) }));
    after.target_in_promoted_listing = memoriesOf(p).some((r: any) => contains(r, target.value));
    s.after = after; put();
    log("b4_after", after);
  }
  return s;
}

// ================= B7: OAuth and plan limits (read-only) =================
async function runB7(meko: Meko) {
  const { rest } = await import("./lib/meko.ts");
  const strip = (o: unknown) => JSON.parse(JSON.stringify(o ?? null, (k, v) => (/email|name$|user_id|stripe|customer/i.test(k) ? undefined : v)));
  const out: any = { at: new Date().toISOString() };
  for (const url of [
    "https://mcp.mekodata.ai/.well-known/oauth-protected-resource/mcp",
    "https://mcp.mekodata.ai/.well-known/oauth-authorization-server",
  ]) {
    const r = await fetch(url, { headers: { "User-Agent": "unsay-phase0b/0.1" } });
    out[url] = { status: r.status, body: await r.json().catch(() => null) };
  }
  out.usage = await rest("GET", "/auth/me/usage", meko.usage, "b7 usage");
  out.usage.body = strip(out.usage.body);
  out.billing_summary = await rest("GET", "/billing/summary", meko.usage, "b7 billing summary");
  out.billing_summary.body = strip(out.billing_summary.body);
  save(`${DIR}/b7_result.json`, out);
  return out;
}

// ================= Move fix: restore exact text after memory_add =================
// memory_add runs extraction and may store reworded text. After each copy: memory_update
// with the exact original text, read back with memory_get_by_id, require an exact match.
// memory_update changes text only, so the original creation date goes in metadata at
// memory_add time.
//  A. The 7 private memories in unsay-phase0b-b2-new: restore the original text from the
//     B2 evidence and read back. (They were copied without metadata; it cannot be added now.)
//  B. One probe memory written in plain form, with metadata: add, compare, update, read
//     back, check metadata survives, then delete the probe.

async function restoreExact(meko: Meko, dp: string, id: string, agent: string, original: string) {
  const get = async () => meko.call("memory_get_by_id", { conversation_id: freshId(), agent_id: agent, datapack_id: dp, memory_id: id }, "restore read back");
  const before = await get();
  const steps: any = { id, before_text: before?.memory ?? before?.data ?? before?.text };
  if (steps.before_text !== original) {
    steps.update_reply = await meko.call("memory_update", { conversation_id: freshId(), agent_id: agent, datapack_id: dp, memory_id: id, text: original }, "restore update");
  } else steps.update_reply = "not needed: already exact";
  const after = await get();
  steps.after = after;
  steps.after_text = after?.memory ?? after?.data ?? after?.text;
  steps.exact = steps.after_text === original;
  return steps;
}

async function runRestore(meko: Meko) {
  runlogPath = `${DIR}/restore_run.json`;
  runlog = load<any[]>(runlogPath, []);
  const b2 = load<any>(B2_STATE, {});
  const dp = b2.new_id;
  const out: any = { at: new Date().toISOString(), datapack_id: dp };

  // A. existing copies
  const rows = (await listAllMemories(meko, dp, WRITER)).rows;
  out.a = [];
  for (const m of rows) {
    const orig = b2.old_memories.find((o: any) => B2_FACTS.some((f) => contains(o.text, f.value) && contains(m, f.value)));
    if (!orig) { out.a.push({ id: memId(m), text: m.data, note: "no original in evidence" }); continue; }
    const r = await restoreExact(meko, dp, memId(m), m.agent_id, orig.text);
    out.a.push({ original_id: orig.id, original_text: orig.text, ...r, metadata_after: r.after?.metadata ?? null });
    log("restore_a", { id: memId(m), exact: r.exact, changed: r.before_text !== orig.text });
  }
  out.a_exact = out.a.filter((x: any) => x.exact).length;
  out.a_total = out.a.length;
  out.a_text_was_already_exact = out.a.filter((x: any) => x.before_text === x.original_text).length;

  // B. probe in plain form, with metadata
  const probeText = "Locker 12 at the Gannet Lane pool: code ZQ4-PR7B.";
  const meta = { unsay_original_created_at: "2026-12-18T15:17:20Z", unsay_original_memory_id: "probe-original", unsay_probe: true };
  const add = await meko.call("memory_add", {
    text: probeText, agent_id: WRITER, datapack_id: dp, conversation_id: freshId(), metadata: JSON.stringify(meta),
  }, "restore probe add");
  const results: any[] = add?.results ?? [];
  out.b = { sent_text: probeText, sent_metadata: meta, add_reply: add, stored_count: results.length };
  log("restore_probe_add", { reply: add });
  if (results.length) {
    const id = results[0].id;
    out.b.stored_text = results[0].memory;
    out.b.rewritten_by_memory_add = results[0].memory !== probeText;
    // Simulate a reworded copy, so the restore path (memory_update + read back) really runs.
    out.b.forced_reword_reply = await meko.call("memory_update", {
      conversation_id: freshId(), agent_id: WRITER, datapack_id: dp, memory_id: id,
      text: "User noted that locker 12 at the Gannet Lane pool uses code ZQ4-PR7B on December 18, 2026",
    }, "restore probe forced reword");
    const r = await restoreExact(meko, dp, id, WRITER, probeText);
    out.b.restore = r;
    out.b.restore_used_update = r.update_reply !== "not needed: already exact";
    out.b.exact_after_update = r.exact;
    out.b.metadata_after_update = r.after?.metadata ?? null;
    out.b.metadata_kept = JSON.stringify(r.after?.metadata ?? {}).includes("2026-12-18T15:17:20Z");
    // extra memories created by the update?
    const all = (await listAllMemories(meko, dp, WRITER)).rows.filter((m) => contains(m, "ZQ4-PR7B"));
    out.b.probe_rows_after_update = all.map((m) => ({ id: memId(m), text: m.data }));
    for (const m of all) {
      await meko.call("memory_delete_by_id", { conversation_id: freshId(), agent_id: m.agent_id ?? WRITER, datapack_id: dp, memory_id: memId(m) }, "restore probe delete");
    }
    out.b.probe_left_after_delete = (await listAllMemories(meko, dp, WRITER)).rows.filter((m) => contains(m, "ZQ4-PR7B")).length;
  }
  out.pass = out.a_exact === out.a_total && out.a_total === 7 && !!out.b.exact_after_update && !!out.b.metadata_kept && !!out.b.restore_used_update;
  save(`${DIR}/restore_result.json`, scrub(out));
  return out;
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
  } else if (args[0] === "b8") {
    await runB8(meko);
  } else if (args[0] === "b8x") {
    const s = await runB8x(meko);
    for (const r of Object.values<any>(s.facts)) console.log(`fact ${r.n}: ${r.result}`);
  } else if (args[0] === "b4") {
    console.log(JSON.stringify(await runB4(meko), null, 1));
  } else if (args[0] === "restore") {
    const o = await runRestore(meko);
    console.log(JSON.stringify({ a_exact: o.a_exact, a_total: o.a_total, a_text_was_already_exact: o.a_text_was_already_exact, b: { stored_text: o.b.stored_text, before_restore: o.b.restore?.before_text, restore_used_update: o.b.restore_used_update, rewritten_by_memory_add: o.b.rewritten_by_memory_add, exact_after_update: o.b.exact_after_update, metadata_after_update: o.b.metadata_after_update, metadata_kept: o.b.metadata_kept, probe_rows_after_update: o.b.probe_rows_after_update, probe_left_after_delete: o.b.probe_left_after_delete }, pass: o.pass }, null, 1));
    console.log("A sample read-back:", JSON.stringify(o.a[0]?.after).slice(0, 600));
  } else if (args[0] === "b7") {
    console.log(JSON.stringify(await runB7(meko), null, 1));
  } else {
    console.error("usage: node scripts/phase0b.ts b1 --from N --to M | repair 2,5 | b2 | b8 | b4 | b7");
    process.exit(2);
  }
  console.log(`usage: ${JSON.stringify(usage.data.by_tool)}`);
} finally {
  await meko.close();
}
