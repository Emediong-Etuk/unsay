// Remover, quick route: clean in place (BUILD_PROMPT 6.4). It acts only on approved items,
// and every action is a recorded step that is safe to repeat after a crash.
//
// Order: clean each message (same seed, neutral wording) and READ IT BACK (trap 10, up to
// 5 tries, waiting longer each time); wait for extraction; then delete every memory that
// contains the words and every memory the cleaning created; then promoted copies (REST);
// then knowledge-base files.
import type { Copy, Inventory } from "./finder.ts";
import { listMemories } from "./finder.ts";
import type { JobRunner } from "./job.ts";
import type { Matcher } from "./matcher.ts";
import type { MekoWriter } from "./meko/client.ts";
import type { Result } from "./meko/types.ts";

export const CLEAN_INPUT = "(message removed)";
export const CLEAN_OUTPUT = "(message removed)";
export const READBACK_WAITS_MS = [5_000, 10_000, 20_000, 40_000, 60_000];
export const DEFAULT_EXTRACTION_WAIT_MS = 60_000;

export type Outcome = "removed" | "cleaned" | "hidden_not_erased" | "waiting_on_someone_else" | "still_there" | "failed";

export type CopyOutcome = {
  key: string;
  store: Copy["store"] | "memory_derived";
  action: string;
  outcome: Outcome;
  detail?: string;
  /** For a step that failed: Meko's error code and detail, with the words masked. Never the words. */
  error?: StepError;
  tries?: number;
};

export type StepError = { code: string; detail?: string };
export const ERROR_DETAIL_MAX = 300;
/** Meko's reply as a step result: "ok", or its error code and detail with the words masked and capped. */
export function stepResult(r: Result<unknown>, m: Matcher): StepError {
  if (r.ok) return { code: "ok" };
  const d = r.error.detail ? m.mask(r.error.detail).slice(0, ERROR_DETAIL_MAX) : undefined;
  return d ? { code: r.error.code, detail: d } : { code: r.error.code };
}
/** A step result stored by an older version was only the code. */
const asStep = (x: StepError | string): StepError => (typeof x === "string" ? { code: x } : x);
const errorPart = (e: StepError) => ({ error: e.detail ? { code: e.code, detail: e.detail } : { code: e.code } });

export type QuickOptions = {
  /** Wait after cleaning, before deleting memories. Set from past jobs' timings. */
  extractionWaitMs?: number;
  /** The seed a message was saved with, if known. Messages saved by our own helper always have one. */
  seedFor?: (conversationId: string, messageId: string) => string | undefined;
  /**
   * After deleting memories, wait this long and list again, up to 3 times, deleting any memory with
   * the words or made from a cleaned conversation that appeared late. Guards a learned wait that
   * turns out too short (section 6.6). Off when not given.
   */
  confirmMs?: number;
  /** Filled in: memory listings made, and time spent waiting for extraction (section 6.6). */
  stats?: { listings: number; waitedMs: number };
};


async function cleanMessage(w: MekoWriter, run: JobRunner, m: Matcher, dp: string, c: Copy, seed: string): Promise<CopyOutcome> {
  const conv = c.conversationId!;
  const agent = c.agentId ?? "meko_agent";
  let lastReadError: StepError | null = null;
  for (let t = 1; t <= READBACK_WAITS_MS.length; t++) {
    const saved = asStep(await run.step(`clean:${c.key}:save:${t}`, async () => stepResult(await w.addMessage(dp, conv, agent, seed, CLEAN_INPUT, CLEAN_OUTPUT), m)));
    if (saved.code !== "ok" && saved.code !== "not_found") {
      return { key: c.key, store: c.store, action: "conversation_add_message (clean)", outcome: "failed", detail: saved.code, ...errorPart(saved), tries: t };
    }
    const read = await run.step(`clean:${c.key}:read:${t}`, async () => {
      await run.clock.sleep(READBACK_WAITS_MS[t - 1]!);
      const r = await w.conversationGet(dp, conv, agent);
      if (!r.ok) return { clean: false, error: stepResult(r, m) };
      const msg = r.value.messages.find((x) => x.message_id === c.messageId);
      return { clean: !!msg && !m.testValue(msg) && msg.input === CLEAN_INPUT, error: null };
    });
    if (read.error) lastReadError = asStep(read.error as StepError | string);
    if (read.clean) return { key: c.key, store: c.store, action: "conversation_add_message (clean), read back", outcome: "cleaned", tries: t };
  }
  return {
    key: c.key, store: c.store, action: "conversation_add_message (clean), read back", outcome: "hidden_not_erased",
    detail: "The cleaned text never showed when read back after 5 tries. Agents cannot search it, but the stored conversation still holds it.",
    ...(lastReadError ? errorPart(lastReadError) : {}),
    tries: READBACK_WAITS_MS.length,
  };
}

export async function quickRoute(w: MekoWriter, run: JobRunner, inv: Inventory, m: Matcher, opts: QuickOptions = {}): Promise<CopyOutcome[]> {
  const dp = inv.datapackId;
  const approved = inv.copies.filter((c) => run.state.approved.includes(c.key));
  for (const c of approved) run.requireApproved(c.key);
  const out: CopyOutcome[] = [];

  // Snapshot of memory ids, to find the memories the cleaning creates.
  const before = await run.step("snapshot_memories", async () => (await listMemories(w, dp, false)).rows.map((r) => r.id));

  // 1. Messages.
  const cleanedConvs = new Set<string>();
  const deletedConvs = new Set<string>();
  for (const c of approved.filter((x) => x.store === "conversation")) {
    const conv = c.conversationId!;
    if (c.messageId) {
      const seed = opts.seedFor?.(conv, c.messageId);
      if (seed) {
        out.push(await cleanMessage(w, run, m, dp, c, seed));
        cleanedConvs.add(conv);
        continue;
      }
    }
    // No known seed (or the words are in the title or metadata): the message cannot be
    // overwritten. Delete the conversation. Its stored copy stays until Meko removes it.
    if (!deletedConvs.has(conv)) {
      const r = asStep(await run.step(`delete_conversation:${conv}`, async () => stepResult(await w.conversationDelete(dp, conv, c.agentId ?? "meko_agent"), m)));
      deletedConvs.add(conv);
      if (r.code !== "ok" && r.code !== "not_found") { out.push({ key: c.key, store: c.store, action: "conversation_delete", outcome: "failed", detail: r.code, ...errorPart(r) }); continue; }
    }
    out.push({
      key: c.key, store: c.store, action: "conversation_delete", outcome: "hidden_not_erased",
      detail: "No known seed, so the message could not be cleaned. The conversation was deleted. Agents cannot search it, but Meko may keep the stored copy for a while.",
    });
  }

  // 2. Wait for extraction to finish on the cleaned messages.
  if (cleanedConvs.size > 0) {
    await run.step("wait_for_extraction", async () => {
      await run.clock.sleep(opts.extractionWaitMs ?? DEFAULT_EXTRACTION_WAIT_MS);
      return opts.extractionWaitMs ?? DEFAULT_EXTRACTION_WAIT_MS;
    });
    if (opts.stats) opts.stats.waitedMs += opts.extractionWaitMs ?? DEFAULT_EXTRACTION_WAIT_MS;
  }

  // 3. Memories: approved copies, any memory that contains the words, and any memory the cleaning created.
  const targets = await run.step("memory_targets", async () => {
    const { rows } = await listMemories(w, dp, false);
    if (opts.stats) opts.stats.listings++;
    const beforeSet = new Set(before);
    return rows
      .filter((r) => run.state.approved.includes(`memory:${r.id}`) || m.test(r.data) || (!beforeSet.has(r.id) && !!r.conversation_id && cleanedConvs.has(r.conversation_id.replace(/-/g, ""))))
      .map((r) => ({ id: r.id, agentId: r.agent_id ?? null, approved: run.state.approved.includes(`memory:${r.id}`), created: !beforeSet.has(r.id) }));
  });
  const teammate = new Set(approved.filter((c) => c.store === "memory" && c.author === "teammate").map((c) => c.id));
  for (const t of targets) {
    const key = `memory:${t.id}`;
    const store = t.approved ? "memory" : "memory_derived";
    if (teammate.has(t.id)) {
      out.push({ key, store, action: "none", outcome: "waiting_on_someone_else", detail: "A teammate wrote this memory. Only they can delete it." });
      continue;
    }
    const r = asStep(await run.step(`delete_memory:${t.id}`, async () => stepResult(await w.memoryDelete(dp, t.id, t.agentId ?? "meko_agent"), m)));
    if (r.code === "ok" || r.code === "not_found") out.push({ key, store, action: "memory_delete_by_id", outcome: "removed", ...(t.created ? { detail: "Created by the cleaning." } : {}) });
    else if (r.code === "agent_id_mismatch") out.push({ key, store, action: "memory_delete_by_id", outcome: "waiting_on_someone_else", detail: "Written by another agent or person. Only they can delete it.", ...errorPart(r) });
    else out.push({ key, store, action: "memory_delete_by_id", outcome: "failed", detail: r.code, ...errorPart(r) });
  }
  // Confirm: late memories (extraction slower than the wait) are found and deleted too.
  if (opts.confirmMs !== undefined) {
    const beforeSet = new Set(before);
    const handled = new Set(targets.map((t) => t.id));
    for (let round = 1; round <= 3; round++) {
      const late = await run.step(`memory_confirm:${round}`, async () => {
        await run.clock.sleep(opts.confirmMs!);
        const { rows } = await listMemories(w, dp, false);
        return rows
          .filter((r) => !handled.has(r.id) && (m.test(r.data) || (!beforeSet.has(r.id) && !!r.conversation_id && cleanedConvs.has(r.conversation_id.replace(/-/g, "")))))
          .map((r) => ({ id: r.id, agentId: r.agent_id ?? null }));
      });
      if (opts.stats) { opts.stats.listings++; opts.stats.waitedMs += opts.confirmMs; }
      if (late.length === 0) break;
      for (const t of late) {
        handled.add(t.id);
        const r = asStep(await run.step(`delete_memory:${t.id}`, async () => stepResult(await w.memoryDelete(dp, t.id, t.agentId ?? "meko_agent"), m)));
        const ok = r.code === "ok" || r.code === "not_found";
        out.push({ key: `memory:${t.id}`, store: "memory_derived", action: "memory_delete_by_id", outcome: ok ? "removed" : "failed", detail: `Appeared after the wait (confirm round ${round}).`, ...(ok ? {} : errorPart(r)) });
      }
    }
  }
  // Approved memories that are already gone count as removed.
  for (const c of approved.filter((x) => x.store === "memory")) {
    if (!out.some((o) => o.key === c.key)) out.push({ key: c.key, store: "memory", action: "none (already gone)", outcome: "removed" });
  }

  // 4. Promoted copies: REST delete (finding 8).
  for (const c of approved.filter((x) => x.store === "promoted")) {
    const r = await run.step(`delete_promoted:${c.id}`, async () => {
      const res = await w.promotedDelete(dp, c.id);
      if (!res.ok && (res.error.status === 404 || res.error.status === 403)) return { code: res.error.status === 404 ? "not_found" : "forbidden" };
      return stepResult(res, m);
    }).then(asStep);
    if (r.code === "ok" || r.code === "not_found") out.push({ key: c.key, store: c.store, action: "DELETE /promoted-memories", outcome: "removed" });
    else if (r.code === "forbidden") out.push({ key: c.key, store: c.store, action: "DELETE /promoted-memories", outcome: "waiting_on_someone_else", detail: "Only the datapack's owner or a maintainer can delete a promoted memory." });
    else out.push({ key: c.key, store: c.store, action: "DELETE /promoted-memories", outcome: "failed", detail: r.code, ...errorPart(r) });
  }

  // 5. Knowledge-base files.
  for (const c of approved.filter((x) => x.store === "knowledge_base")) {
    const r = await run.step(`delete_file:${c.id}`, async () => {
      const res = await w.kbDeleteDocument(dp, c.id);
      return res.ok ? { code: res.value.s3_deleted === false ? "ok_file_may_remain" : "ok" } : stepResult(res, m);
    }).then(asStep);
    if (r.code === "ok" || r.code === "not_found") out.push({ key: c.key, store: c.store, action: "knowledgebase_delete_document", outcome: "removed" });
    else if (r.code === "ok_file_may_remain") out.push({ key: c.key, store: c.store, action: "knowledgebase_delete_document", outcome: "removed", detail: "Meko removed the searchable text but says the stored file may still exist." });
    else if (r.code === "FORBIDDEN") out.push({ key: c.key, store: c.store, action: "knowledgebase_delete_document", outcome: "waiting_on_someone_else", detail: "Only the owner, a maintainer or the person who uploaded the file can delete it." });
    else out.push({ key: c.key, store: c.store, action: "knowledgebase_delete_document", outcome: "failed", detail: r.code, ...errorPart(r) });
  }

  // 6. Copies only search can reach (a deleted conversation still in the index): the quick
  //    route cannot remove these. Only a move does.
  for (const c of approved.filter((x) => x.store === "search_only")) {
    out.push({ key: c.key, store: c.store, action: "none", outcome: "still_there", detail: "Meko's search index still holds this, and nothing but deleting the datapack removes it. A move is needed." });
  }
  return out;
}
