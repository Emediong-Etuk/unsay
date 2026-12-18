// Writes the Checker may need, done by the caller's writer (BUILD_PROMPT 6.5). The Checker
// itself only gets a reader.
import type { CheckerHelpers } from "./checker.ts";
import { listMemories } from "./finder.ts";
import type { Clock } from "./job.ts";
import type { MekoWriter } from "./meko/client.ts";
import { AGENTS } from "./meko/types.ts";

export const CONTROL_MEMORY = "Unsay control note: the community garden water tap is beside the north gate of the allotments.";
export const PROBE_INPUT = "Unsay setting check: this sentence tests whether conversation search is switched off for this datapack, and holds no facts.";
export const PROBE_OUTPUT = "Understood. This is only a test of the conversation search setting for this datapack.";

export function checkerHelpers(w: MekoWriter, clock: Clock, opts: { extractionWaitMs?: number } = {}): CheckerHelpers {
  return {
    async optOutProbe(dp) {
      const d = await w.datapackDescribe(dp);
      if (!d.ok || d.value.conversation_search_opt_out !== true) return false;
      const c = await w.conversationCreate(dp, AGENTS.checker, "Unsay setting check");
      if (!c.ok) return false;
      let skipped = false;
      for (let t = 0; t < 3; t++) {
        const r = await w.addMessage(dp, c.value.id, AGENTS.checker, "unsay-setting-check", PROBE_INPUT, PROBE_OUTPUT);
        if (r.ok) { skipped = r.value.conversation_search_skipped === "datapack_opted_out"; break; }
        if (r.error.code !== "not_found") break;
        await clock.sleep(5_000 * (t + 1)); // finding 10
      }
      // Remove anything the test message created.
      await clock.sleep(opts.extractionWaitMs ?? 20_000);
      const { rows } = await listMemories(w, dp, false);
      for (const m of rows) if (m.conversation_id?.replace(/-/g, "") === c.value.id) await w.memoryDelete(dp, m.id, m.agent_id ?? AGENTS.checker);
      await w.conversationDelete(dp, c.value.id, AGENTS.checker);
      return skipped;
    },
    async plantMemoryControl(dp) {
      const r = await w.memoryAdd(dp, AGENTS.checker, CONTROL_MEMORY, { unsay_control: true });
      const id = r.ok ? r.value[0]?.id : undefined;
      if (!id) return null;
      const back = await w.memoryGetById(dp, id, AGENTS.checker);
      const text = back.ok ? (back.value.memory ?? back.value.data) : CONTROL_MEMORY;
      return { id, text, remove: async () => { await w.memoryDelete(dp, id, AGENTS.checker); } };
    },
  };
}
