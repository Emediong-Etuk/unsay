// unsay-log: Unsay's own datapack (sections 6.1, 6.6, 6.7, 5.4). One conversation per job holds the
// decision turns (the trace the Why page reads back); lessons are memories; receipts are artifacts.
// Never the words: every record is checked against the job's matcher before it is sent, and a record
// that holds them is refused. The log is found by name and never created here: creating it waits on
// Meko (finding 19), so open() answers null until it exists, and everything that uses it is skipped.
import { randomBytes } from "node:crypto";
import type { MekoReader, MekoWriter } from "./meko/client.ts";
import type { Matcher } from "./matcher.ts";
import { DEFAULT_EXTRACTION_WAIT_MS } from "./remover.ts";

export const LOG_NAME = "unsay-log";
/** The Remover writes the log: it is the agent that decides. */
export const LOG_AGENT = "unsay_remover";
/** A lesson's timing is used only once it holds in this many jobs (section 6.6). */
export const LESSONS_NEEDED = 3;
/** The learned wait is this many times the slowest extraction seen. */
export const WAIT_MARGIN = 1.5;
export const MIN_WAIT_MS = 5_000;

export type Turn = { messageId: string; step: string; because: string; at: string | null };
export type Lesson = { job: string; extractionMs: number; memoryId?: string };
export type LogJob = { conversationId: string; jobId: string };

const LESSON = /Lesson \(job ([\w.-]+)\): extraction finished (\d+(?:\.\d+)?) seconds after the message was saved/g;
export const lessonText = (job: string, ms: number) => `Lesson (job ${job}): extraction finished ${Math.round(ms / 100) / 10} seconds after the message was saved.`;
const seed = () => `unsay-log-${randomBytes(8).toString("hex")}`;
const val = <T>(r: { ok: true; value: T } | { ok: false; error: { code: string } }, what: string): T => {
  if (!r.ok) throw new Error(`${what}: ${r.error.code}`);
  return r.value;
};

/** The wait before deleting memories, from past timings: the default until LESSONS_NEEDED jobs agree. */
export function waitFromLessons(lessons: Lesson[], defaultMs = DEFAULT_EXTRACTION_WAIT_MS): { waitMs: number; because: string } {
  const def = defaultMs / 1000;
  if (lessons.length < LESSONS_NEEDED) {
    return { waitMs: defaultMs, because: `Only ${lessons.length} past timing${lessons.length === 1 ? "" : "s"} in unsay-log (${LESSONS_NEEDED} needed), so the wait is the default ${def} seconds.` };
  }
  const max = Math.max(...lessons.map((l) => l.extractionMs));
  const waitMs = Math.min(defaultMs, Math.max(MIN_WAIT_MS, Math.ceil((max * WAIT_MARGIN) / 1000) * 1000));
  return {
    waitMs,
    because: `${lessons.length} past jobs in unsay-log: extraction finished in at most ${Math.round(max / 100) / 10} seconds, so the wait is ${waitMs / 1000} seconds (${WAIT_MARGIN} times that, at least ${MIN_WAIT_MS / 1000}, at most the default ${def}). A check after the deletes catches anything slower.`,
  };
}

export class JobTrace {
  readonly #log: UnsayLog;
  readonly #m: Matcher;
  readonly conversationId: string;
  readonly jobId: string;
  constructor(log: UnsayLog, conversationId: string, jobId: string, m: Matcher) {
    this.#log = log; this.conversationId = conversationId; this.jobId = jobId; this.#m = m;
  }

  /** One decision turn: what was done, and why, in plain words. Refused if it holds the words. */
  async decision(step: string, because: string): Promise<string> {
    if (this.#m.test(step) || this.#m.test(because)) throw new Error("A log record held the words; it was not sent.");
    const r = val(await this.#log.w.addMessage(this.#log.id, this.conversationId, LOG_AGENT, seed(), `Decision: ${step}`, because), "log decision");
    return r.message_id;
  }
}

export class UnsayLog {
  readonly w: MekoWriter;
  readonly id: string;
  private constructor(w: MekoWriter, id: string) { this.w = w; this.id = id; }

  /** The log datapack if it exists, else null (the log is then switched off). Never creates it. */
  static async open(w: MekoWriter): Promise<UnsayLog | null> {
    const list = await w.datapackList();
    if (!list.ok) return null;
    const d = list.value.find((x) => x.datapack_name === LOG_NAME);
    return d ? new UnsayLog(w, d.datapack_id) : null;
  }

  async startJob(jobId: string, m: Matcher): Promise<JobTrace> {
    const c = val(await this.w.conversationCreate(this.id, LOG_AGENT, `job ${jobId}`), "log job");
    return new JobTrace(this, c.id, jobId, m);
  }

  /** One context_search on unsay-log for past timings (section 6.6). Each job counts once. */
  async pastTimings(): Promise<Lesson[]> {
    const r = await this.w.contextSearch(this.id, "extraction finished seconds after the message was saved", { agentId: LOG_AGENT, forceSource: "memory", limit: 20 });
    if (!r.ok) return [];
    const byJob = new Map<string, Lesson>();
    for (const x of JSON.stringify(r.value).matchAll(LESSON)) byJob.set(x[1]!, { job: x[1]!, extractionMs: Number(x[2]) * 1000 });
    return [...byJob.values()];
  }

  async lesson(jobId: string, extractionMs: number): Promise<void> {
    val(await this.w.memoryAdd(this.id, LOG_AGENT, lessonText(jobId, extractionMs), { kind: "lesson", job: jobId, extraction_ms: Math.round(extractionMs) }), "log lesson");
  }

  /** The signed receipt, stored as an artifact (section 6.7). Returns its content hash. */
  async storeReceipt(jobId: string, receipt: unknown): Promise<string> {
    const bytes = Buffer.from(JSON.stringify(receipt, null, 2));
    return val(await this.w.artifactPut(this.id, `receipt-${jobId}.json`, bytes, "application/json", LOG_AGENT), "log receipt").contentHash;
  }

  async readReceipt(hash: string): Promise<unknown> {
    return JSON.parse(val(await this.w.artifactGet(this.id, hash, LOG_AGENT), "log receipt read").bytes.toString("utf8"));
  }

  /** The jobs recorded, newest first. */
  async jobs(): Promise<LogJob[]> {
    const out: LogJob[] = [];
    for (let offset = 0; offset < 10_000; ) {
      const page = val(await this.w.conversationList(this.id, { agentId: LOG_AGENT, limit: 200, offset }), "log list");
      for (const c of page.conversations) { const j = /^job (.+)$/.exec(c.title ?? ""); if (j) out.push({ conversationId: c.id, jobId: j[1]! }); }
      if (!page.has_more || page.conversations.length === 0) break;
      offset += page.conversations.length;
    }
    return out.reverse();
  }

  /** A job's decisions, read back from Meko: the trace the Why page shows. */
  async readJob(conversationId: string): Promise<Turn[]> {
    const c = val(await this.w.conversationGet(this.id, conversationId, LOG_AGENT), "log read");
    return c.messages
      .filter((x) => x.input.startsWith("Decision: "))
      .map((x) => ({ messageId: x.message_id, step: x.input.slice("Decision: ".length), because: x.output, at: x.created_at ?? null }));
  }

  /** Every lesson stored, by listing (not a search): for the approval step. */
  async lessons(): Promise<Lesson[]> {
    const out: Lesson[] = [];
    for (let page = 1; ; page++) {
      const r = val(await this.w.memoryPage(this.id, page, 100), "log lessons");
      for (const m of r.rows) for (const x of m.data.matchAll(LESSON)) out.push({ job: x[1]!, extractionMs: Number(x[2]) * 1000, memoryId: m.id });
      if (page >= r.total_pages || r.rows.length === 0) return out;
    }
  }

  /** Promotes lessons to the shared knowledge base. Only on the owner's approval (section 6.6). */
  async promote(memoryIds: string[]): Promise<void> {
    val(await this.w.memoryPromote(this.id, memoryIds, LOG_AGENT), "log promote");
  }
}

/** Read-only use of the log (the Why page): the same reads, with no write methods exposed. */
export type LogReader = Pick<UnsayLog, "jobs" | "readJob" | "readReceipt">;
export type { MekoReader };

// Plain-words decisions for a quick-route job, built from counts and results only (never the words
// or the label), so someone who is not an engineer can read each one in under 2 minutes (5.4).
type Inv = { copies: { store: string }[] };
type Out = { outcome: string }[];
type Rep = { overall: string; stores: { store: string; result: string; control: { kind: string; found: boolean } }[] };
const STORE_WORDS: Record<string, string> = { memory: "memory", conversation: "past conversation", promoted: "shared memory", knowledge_base: "knowledge-base file" };
const n = (k: number, one: string, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;

export function explainFound(inv: Inv): [string, string] {
  const by: Record<string, number> = {};
  for (const c of inv.copies) by[c.store] = (by[c.store] ?? 0) + 1;
  const parts = Object.entries(by).map(([s, k]) => n(k, STORE_WORDS[s] ?? s, STORE_WORDS[s] === "memory" ? "memories" : undefined));
  return [`Found ${n(inv.copies.length, "copy", "copies")}`, `The Finder listed every memory and conversation in the datapack and matched the words on this computer: ${parts.join(", ") || "none"}.`];
}

export function explainRoute(): [string, string] {
  return ["Clean in place", "Conversation search was off in this datapack before the message was saved, so the message never entered Meko's search index. Saving it again with neutral words and deleting its memories leaves nothing to find, so no move is needed."];
}

export function explainOutcomes(out: Out): [string, string] {
  const done = out.filter((o) => o.outcome === "removed" || o.outcome === "cleaned").length;
  const other = out.filter((o) => o.outcome !== "removed" && o.outcome !== "cleaned").map((o) => o.outcome.replace(/_/g, " "));
  return [`Removed or cleaned ${done} of ${out.length}`, other.length ? `Not done: ${other.join(", ")}. The result cannot be Gone while any copy is left.` : "Every copy was removed or cleaned, and each cleaning was read back."];
}

export function explainCheck(r: Rep): [string, string] {
  const answered = r.stores.filter((s) => s.control.kind !== "none");
  const ok = answered.filter((s) => s.control.found).length;
  return [`Checker: ${r.overall.replace(/_/g, " ")}`, `A separate agent asked again from fresh sessions, without reading what the Remover did. ${ok} of ${answered.length} control facts came back, which shows the searches were working. ${r.stores.map((s) => `${STORE_WORDS[s.store] ?? s.store}: ${s.result.replace(/_/g, " ")}`).join("; ")}.`];
}

const ms = (t: unknown): number | null => (typeof t === "number" ? t : typeof t === "string" && !Number.isNaN(Date.parse(t)) ? Date.parse(t) : null);

/**
 * How long Meko took to make a memory from a saved message: the earliest memory made from that
 * conversation, minus when the message was saved. From a listing (not a search); null if none yet.
 */
export async function extractionMsFor(r: MekoReader, datapackId: string, conversationId: string, savedAt: number): Promise<number | null> {
  const want = conversationId.replace(/-/g, "");
  let first: number | null = null;
  for (let page = 1; ; page++) {
    const res = await r.memoryPage(datapackId, page, 100);
    if (!res.ok) return null;
    for (const m of res.value.rows as { conversation_id?: string | null; created_at?: unknown }[]) {
      const t = ms(m.created_at);
      if (m.conversation_id && m.conversation_id.replace(/-/g, "") === want && t !== null) first = first === null ? t : Math.min(first, t);
    }
    if (page >= res.value.total_pages || res.value.rows.length === 0) break;
  }
  return first === null ? null : Math.max(0, first - savedAt);
}

export type QuickJobRecord = {
  jobId: string; m: Matcher; inv: Inv; outcomes: Out; report: Rep;
  wait: { waitMs: number; because: string }; extractionMs: number | null; receipt: unknown;
};

/** Writes a finished quick-route job to unsay-log: its decisions, its lesson, and its receipt. */
export async function recordQuickJob(log: UnsayLog, j: QuickJobRecord): Promise<{ conversationId: string; receiptHash: string; turns: number }> {
  const t = await log.startJob(j.jobId, j.m);
  let turns = 0;
  const say = async ([step, because]: [string, string]) => { await t.decision(step, because); turns++; };
  await say(explainFound(j.inv));
  await say(explainRoute());
  await say([`Waited ${j.wait.waitMs / 1000} seconds before deleting memories`, j.wait.because]);
  await say(explainOutcomes(j.outcomes));
  await say(explainCheck(j.report));
  const receiptHash = await log.storeReceipt(j.jobId, j.receipt);
  await say(["Receipt stored", `The signed receipt is stored in unsay-log as an artifact (SHA-256 ${receiptHash.slice(0, 16)}…), so it can be read back and checked offline.`]);
  if (j.extractionMs !== null) await log.lesson(j.jobId, j.extractionMs);
  return { conversationId: t.conversationId, receiptHash, turns };
}

// ---------- adopting an unsay-log made by hand in the Meko portal (finding 19)

export type AdoptStep = { at: string; step: string; ok: boolean; detail: Record<string, unknown> };
export type AdoptResult = { ok: boolean; datapackId: string | null; refused: string | null; steps: AdoptStep[] };
export const PROBE_TEXT = "Probe from Unsay: this sentence checks that conversation search is switched off in Unsay's own log before anything else is saved here.";

/**
 * Reuses unsay-log only if it is empty, then makes it safe before anything is saved in it:
 *  1. find it by name (never created here);
 *  2. refuse unless it holds no conversations, no memories (shared ones included) and no files;
 *  3. switch conversation search off and read the setting back;
 *  4. save one full-sentence probe and confirm Meko marked it skipped (datapack_opted_out).
 * Any doubt stops it, and nothing else is saved. Every call goes through the given clients.
 */
export async function adoptLog(r: MekoReader, w: MekoWriter, now: () => number = Date.now): Promise<AdoptResult> {
  const steps: AdoptStep[] = [];
  const note = (step: string, ok: boolean, detail: Record<string, unknown> = {}) => steps.push({ at: new Date(now()).toISOString(), step, ok, detail });
  const stop = (why: string, id: string | null = null): AdoptResult => ({ ok: false, datapackId: id, refused: why, steps });

  const list = await r.datapackList();
  if (!list.ok) { note("datapack_list", false, { error: list.error.code }); return stop("datapack_list failed"); }
  const found = list.value.filter((d) => d.datapack_name === LOG_NAME);
  note("datapack_list", found.length === 1, { found: found.length });
  if (found.length !== 1) return stop(found.length === 0 ? "unsay-log does not exist" : "more than one datapack is named unsay-log");
  const id = found[0]!.datapack_id;

  // 2. Empty?
  const convs = await r.conversationList(id, { limit: 200, agentId: AGENTS_FOR_LISTING });
  if (!convs.ok) { note("conversation_list", false, { error: convs.error.code }); return stop("its conversations could not be listed", id); }
  const nConv = convs.value.conversations.length + (convs.value.has_more ? 1 : 0);
  note("conversation_list", nConv === 0, { conversations: convs.value.conversations.length, has_more: convs.value.has_more });
  if (nConv > 0) return stop("it already holds conversations", id);
  for (const promoted of [false, true]) {
    const mem = await r.memoryPage(id, 1, 100, { promoted, agentId: AGENTS_FOR_LISTING });
    if (!mem.ok) { note(promoted ? "promoted memories" : "memory_get_all", false, { error: mem.error.code }); return stop("its memories could not be listed", id); }
    const n = Math.max(mem.value.total ?? 0, mem.value.rows.length);
    note(promoted ? "promoted memories" : "memory_get_all", n === 0, { memories: n });
    if (n > 0) return stop(promoted ? "it already holds shared memories" : "it already holds memories", id);
  }
  const d0 = await r.datapackDescribe(id);
  if (!d0.ok) { note("datapack_describe", false, { error: d0.error.code }); return stop("it could not be described", id); }
  const files = Number((d0.value as Record<string, unknown>)["knowledge_base_file_count"] ?? 0);
  const memCount = Number(d0.value.memory_count ?? 0);
  note("datapack_describe", files === 0 && memCount === 0, { memory_count: memCount, knowledge_base_file_count: files, conversation_search_opt_out: d0.value.conversation_search_opt_out ?? null });
  if (files > 0 || memCount > 0) return stop("it already holds memories or files", id);

  // 3. Search off, read back.
  const up = await w.setConversationSearchOptOut(id, true);
  note("datapack_update opt out", up.ok, up.ok ? {} : { error: up.error.code });
  if (!up.ok) return stop("conversation search could not be switched off", id);
  const d1 = await r.datapackDescribe(id);
  const off = d1.ok && d1.value.conversation_search_opt_out === true;
  note("datapack_describe read back", off, d1.ok ? { conversation_search_opt_out: d1.value.conversation_search_opt_out ?? null } : { error: d1.error.code });
  if (!off) return stop("the setting did not read back as off", id);

  // 4. One full-sentence probe, marked skipped.
  const c = await w.conversationCreate(id, LOG_AGENT, "probe: conversation search off");
  if (!c.ok) { note("conversation_create", false, { error: c.error.code }); return stop("the probe conversation could not be made", id); }
  note("conversation_create", true, {});
  const m = await w.addMessage(id, c.value.id, LOG_AGENT, `unsay-log-probe-${randomBytes(6).toString("hex")}`, PROBE_TEXT, "Noted: this is only a probe.");
  const skipped = m.ok && m.value.conversation_search_skipped === "datapack_opted_out";
  note("probe message", skipped, m.ok ? { status: (m.value as Record<string, unknown>)["status"] ?? null, conversation_search_skipped: m.value.conversation_search_skipped ?? null } : { error: m.error.code });
  if (!skipped) return stop("the probe was not marked skipped: nothing else will be saved", id);
  return { ok: true, datapackId: id, refused: null, steps };
}
/** Listing does not filter by agent (the Finder lists everything with its own id). */
const AGENTS_FOR_LISTING = "unsay_finder";
