// Remover, the move (BUILD_PROMPT 6.4). Steps 1 to 8 change nothing in the old datapack,
// so the user can stop at any point. Step 9, deleting the old datapack, is in
// move-delete.ts and runs only when every condition holds.
import { createHash } from "node:crypto";
import type { Inventory } from "./finder.ts";
import { listMemories, passages } from "./finder.ts";
import type { WordsGuard } from "./guard.ts";
import type { JobRunner } from "./job.ts";
import type { Matcher } from "./matcher.ts";
import type { MekoReader, MekoWriter } from "./meko/client.ts";
import { AGENTS } from "./meko/types.ts";
import type { MekoTransport, Memory } from "./meko/types.ts";
import type { UsageMeter } from "./meko/usage.ts";
import { deleteOldDatapack } from "./move-delete.ts";
import { notEmptyReason } from "./empty.ts";

export const MOVE_WARNINGS = [
  "A move creates one new datapack, which uses one of the datapacks your Meko plan allows.",
  "Meko may still count deleted datapacks against that allowance.",
  "Nothing in your old datapack changes until the new one has passed its check and you type the old datapack's name.",
];

export type MoveInput = {
  inv: Inventory;
  oldName: string;
  newName: string;
  myUserId: string;
  isOwner: boolean;
  /** Datapacks the user owns that are not deleted, including this one. */
  ownedDatapacks: number;
  isDefault: boolean;
  /**
   * The new datapack was made by hand in the Meko portal, because datapack_create fails on the
   * account (finding 19): `newName` names it, and Unsay never creates one. It is used only if it is
   * the one datapack with that name, is not the old one, and holds no conversations, memories or
   * files. Then the same gate as a created one: search off and read back, a full-sentence test
   * message marked skipped, and a search that does not return it, before anything is copied.
   */
  handMade?: boolean;
};

/** `error` is Meko's code; `errorDetail` its detail, capped. Moved memories never hold the words. */
export type MoveCopy = { from: string; to: string | null; exact: boolean; restored: boolean; error?: string; errorDetail?: string };
const detailOf = (e: { detail?: string }) => (e.detail ? { errorDetail: e.detail.slice(0, 300) } : {});

export type MovePrepared =
  | { status: "refused"; reason: string; firstAid: string[] }
  | { status: "stopped"; reason: string; newDatapackId?: string }
  | {
      status: "ready_to_check";
      newDatapackId: string;
      gate: { describeOptOut: boolean; testSkipped: boolean; searchReturnedTest: boolean; testMemoriesDeleted: number };
      copies: MoveCopy[];
      keptAllMatched: boolean;
      left: { teammateMemories: { id: string; agentId: string | null }[]; promoted: { id: string; preview: string }[]; files: { id: string; preview: string }[]; conversations: number };
    };

const GATE_PHRASE = "amber lantern seven";

export async function prepareMove(w: MekoWriter, run: JobRunner, input: MoveInput, m: Matcher): Promise<MovePrepared> {
  const old = input.inv.datapackId;

  // 1. Refuse what Meko does not allow (docs): not the owner, the last datapack, the default one.
  const firstAid = [
    "Delete the memory that holds the words.",
    "Switch conversation search off for this datapack, so nothing new gets in.",
    "The words stay in Meko's search index: the result stays Still there.",
  ];
  if (!input.isOwner) return { status: "refused", reason: "Only the owner can delete the old datapack, so only the owner can move it.", firstAid };
  if (input.isDefault || input.oldName === "meko_default_datapack") return { status: "refused", reason: "Meko does not allow deleting the default datapack.", firstAid };
  if (input.ownedDatapacks <= 1) return { status: "refused", reason: "Meko does not allow deleting your last datapack.", firstAid };

  // 2. Create the new datapack (or take the empty one made by hand). If either fails, stop and change nothing.
  if (input.handMade) {
    const picked = await run.step("hand_made_datapack", () => pickHandMade(w, old, input.newName));
    if (!picked.id) return { status: "stopped", reason: `Unsay will not use "${input.newName}": ${picked.error}. Nothing was changed.` };
  }
  const created = input.handMade ? run.result<{ id: string | null; error: string | null }>("hand_made_datapack")! : await run.step("create_datapack", async () => {
    const r = await w.datapackCreate(input.newName, `Moved from ${input.oldName} by Unsay. Conversation search is switched off.`);
    if (r.ok) return { id: r.value.datapack_id, error: null };
    // A crash after Meko created it but before we recorded it: find it by name.
    if (r.error.code === "datapack_name_taken" && (run.state.steps["create_datapack"]?.tries ?? 1) > 1) {
      const list = await w.datapackList();
      const found = list.ok ? list.value.find((d) => d.datapack_name === input.newName) : undefined;
      if (found) return { id: found.datapack_id, error: null };
    }
    return { id: null, error: r.error.code };
  });
  if (!created.id) {
    const reason = created.error === "datapack_limit_reached"
      ? "Meko would not create the new datapack: your plan's datapack allowance is used up (deleted datapacks may still count). Nothing was changed."
      : `Meko would not create the new datapack (${created.error}). Nothing was changed.`;
    return { status: "stopped", reason };
  }
  const neu = created.id;

  // Switch conversation search off, and prove it before copying anything (agreed 18 Dec):
  // the setting reads true, a full-sentence test message is skipped, a fresh-session
  // conversation search does not return it. Then delete what the test message created.
  await run.step("opt_out", async () => (await w.setConversationSearchOptOut(neu, true)).ok);
  const describeOptOut = await run.step("gate_describe", async () => {
    const d = await w.datapackDescribe(neu);
    return d.ok && d.value.conversation_search_opt_out === true;
  });
  const sessionId = createHash("sha256").update(`${run.state.id}:gate`).digest("hex").slice(0, 32);
  const conv = await run.step("gate_conversation", async () => {
    const c = await w.conversationCreate(neu, AGENTS.remover, "Unsay setup check", sessionId);
    return c.ok ? c.value.id : null;
  });
  const testSkipped = await run.step("gate_message", async () => {
    if (!conv) return false;
    for (let t = 0; t < 3; t++) {
      const r = await w.addMessage(neu, conv, AGENTS.remover, "unsay-setup-check",
        `Setup note for Unsay: the check phrase for this new datapack is ${GATE_PHRASE}.`,
        `Noted. The check phrase for this new datapack is ${GATE_PHRASE}.`);
      if (r.ok) return r.value.conversation_search_skipped === "datapack_opted_out";
      if (r.error.code !== "not_found") return false;
      await run.clock.sleep(5_000 * (t + 1)); // finding 10
    }
    return false;
  });
  const searchReturnedTest = await run.step("gate_search", async () => {
    await run.clock.sleep(30_000);
    const r = await w.contextSearch(neu, "What is the check phrase for this new datapack?", { forceSource: "conversation", agentId: AGENTS.checker });
    return !r.ok || passages(r.value).some((p) => p.text.toLowerCase().includes(GATE_PHRASE));
  });
  const testMemoriesDeleted = await run.step("gate_clear", async () => {
    await run.clock.sleep(20_000);
    const { rows } = await listMemories(w, neu, false);
    let n = 0;
    for (const row of rows) if ((await w.memoryDelete(neu, row.id, row.agent_id ?? AGENTS.remover)).ok) n++;
    return n;
  });
  const gate = { describeOptOut, testSkipped, searchReturnedTest, testMemoriesDeleted };
  if (!describeOptOut || !testSkipped || searchReturnedTest) {
    return { status: "stopped", newDatapackId: neu, reason: "We could not prove that conversation search is off in the new datapack, so nothing was copied. Your old datapack is unchanged." };
  }

  // 3. Copy the user's own memories, leaving out every match. Keep agent_id. The copy gets
  //    a new created_at, so the original date goes in metadata. Restore exact text if
  //    memory_add changed it, read back, require an exact match.
  // Only memories WITHOUT the words are recorded: the job store must never hold them.
  const oldRows: Memory[] = await run.step("old_memories", async () => (await listMemories(w, old, false)).rows.filter((r) => !m.test(r.data)).map((r) => ({
    id: r.id, data: r.data, agent_id: r.agent_id ?? null, created_at: r.created_at,
    metadata: { user_id: (r as Record<string, unknown>)["user_id"] ?? null },
  })));
  const own = (r: Memory) => r.metadata?.["user_id"] === input.myUserId;
  const kept = oldRows.filter((r) => !m.test(r.data) && own(r));
  const copies: MoveCopy[] = [];
  for (const r of kept) {
    copies.push(await run.step(`copy:${r.id}`, () => copyOne(w, run, neu, r, `copy:${r.id}`)));
  }
  const keptAllMatched = copies.length === kept.length && copies.every((c) => c.exact);
  run.setData("move", { newDatapackId: neu, keptAllMatched, isOwner: input.isOwner, oldName: input.oldName });

  // 4-7. What does not move: a teammate's memories, promoted memories, files, conversations.
  const promoted = (await listMemories(w, old, true)).rows.filter((r) => !m.test(r.data)).map((r) => ({ id: r.id, preview: r.data.slice(0, 120) }));
  return {
    status: "ready_to_check", newDatapackId: neu, gate, copies, keptAllMatched,
    left: {
      teammateMemories: oldRows.filter((r) => !own(r) && !m.test(r.data)).map((r) => ({ id: r.id, agentId: r.agent_id ?? null })),
      promoted,
      files: input.inv.copies.filter((c) => c.store === "knowledge_base").map((c) => ({ id: c.id, preview: c.preview })),
      conversations: input.inv.conversations.length,
    },
  };
}

export type HandMadeStep = { step: string; ok: boolean; detail: Record<string, unknown> };

/** Finds the datapack made by hand by its name and checks it is empty. Lists and describes only. */
async function pickHandMade(w: MekoWriter, old: string, name: string): Promise<{ id: string | null; error: string | null; steps: HandMadeStep[] }> {
  const steps: HandMadeStep[] = [];
  const no = (error: string) => ({ id: null, error, steps });
  if (name === "meko_default_datapack") return no("it is the default datapack");
  const list = await w.datapackList();
  if (!list.ok) { steps.push({ step: "datapack_list", ok: false, detail: { error: list.error.code } }); return no("the datapacks could not be listed"); }
  const found = list.value.filter((d) => d.datapack_name === name);
  steps.push({ step: "datapack_list", ok: found.length === 1, detail: { found: found.length } });
  if (found.length !== 1) return no(found.length === 0 ? "no datapack has that name (Unsay does not create it)" : "more than one datapack has that name");
  const id = found[0]!.datapack_id;
  if (id === old) return no("it is the datapack being moved");
  const why = await notEmptyReason(w, id, (step, ok, detail = {}) => steps.push({ step, ok, detail }));
  return why ? no(why) : { id, error: null, steps };
}

async function copyOne(w: MekoWriter, run: JobRunner, neu: string, r: Memory, stepKey: string): Promise<MoveCopy> {
  const agent = r.agent_id ?? "meko_agent";
  let id: string | null = null;
  // Repeating after a crash: the copy may already exist. Find it by its metadata.
  if ((run.state.steps[stepKey]?.tries ?? 1) > 1) {
    const { rows } = await listMemories(w, neu, false);
    id = rows.find((x) => x.metadata?.["unsay_original_memory_id"] === r.id)?.id ?? null;
  }
  if (!id) {
    const add = await w.memoryAdd(neu, agent, r.data, { unsay_original_memory_id: r.id, unsay_original_created_at: r.created_at ?? null, unsay_job: run.state.id });
    if (!add.ok) return { from: r.id, to: null, exact: false, restored: false, error: add.error.code, ...detailOf(add.error) };
    id = add.value[0]?.id ?? null;
    if (!id) return { from: r.id, to: null, exact: false, restored: false, error: "memory_add stored nothing" };
  }
  let back = await w.memoryGetById(neu, id, agent);
  let restored = false;
  const text = (x: typeof back) => (x.ok ? (x.value.memory ?? x.value.data) : null);
  if (text(back) !== r.data) {
    const u = await w.memoryUpdate(neu, id, agent, r.data);
    if (!u.ok) return { from: r.id, to: id, exact: false, restored: false, error: u.error.code, ...detailOf(u.error) };
    restored = true;
    back = await w.memoryGetById(neu, id, agent);
  }
  return { from: r.id, to: id, exact: text(back) === r.data, restored };
}

/** Step 8 is the Checker (checker.ts). Step 9: delete the old datapack, then confirm its id is refused. */
export async function finishMove(
  run: JobRunner, transport: MekoTransport, guard: WordsGuard, meter: UsageMeter, reader: MekoReader, typedName: string,
): Promise<{ deleted: "deleted" | "already_gone"; oldIdRefused: boolean; newDatapackId: string }> {
  const move = run.state.data["move"] as { newDatapackId: string; keptAllMatched: boolean; isOwner: boolean; oldName: string } | undefined;
  if (!move) throw new Error("The move has not been prepared in this job.");
  const check = run.result<{ passed: boolean }>("check_new");
  const del = await run.step("delete_old", async () => (await deleteOldDatapack(transport, guard, meter, run.state.datapackId, {
    isOwner: move.isOwner, newDatapackCheckPassed: check?.passed === true, everyKeptMemoryMatched: move.keptAllMatched,
    typedName, oldName: move.oldName,
  })).status);
  const refused = await run.step("confirm_old_refused", async () => {
    const r = await reader.datapackDescribe(run.state.datapackId);
    return !r.ok && r.error.code === "datapack_access_denied";
  });
  return { deleted: del, oldIdRefused: refused, newDatapackId: move.newDatapackId };
}
