// The ONLY place in Unsay that may delete a datapack (BUILD_PROMPT 7): step 9 of a move.
// A test checks that the tool name appears in no other source file.
//
// It refuses unless all four conditions hold: the user is the owner, the new datapack
// passed its check in this job, every kept memory was matched, and the user typed the
// old datapack's name.
import type { WordsGuard } from "./guard.ts";
import { asError, freshId } from "./meko/client.ts";
import type { MekoTransport } from "./meko/types.ts";
import type { UsageMeter } from "./meko/usage.ts";

export type DeleteConditions = {
  isOwner: boolean;
  newDatapackCheckPassed: boolean;
  everyKeptMemoryMatched: boolean;
  typedName: string;
  oldName: string;
};

export class DeleteRefused extends Error {
  readonly missing: string[];
  constructor(missing: string[]) {
    super(`The old datapack was not deleted: ${missing.join("; ")}.`);
    this.name = "DeleteRefused";
    this.missing = missing;
  }
}

export function missingConditions(c: DeleteConditions): string[] {
  const missing: string[] = [];
  if (c.isOwner !== true) missing.push("you are not the owner");
  if (c.newDatapackCheckPassed !== true) missing.push("the new datapack has not passed its check in this job");
  if (c.everyKeptMemoryMatched !== true) missing.push("not every kept memory arrived unchanged in the new datapack");
  if (typeof c.typedName !== "string" || typeof c.oldName !== "string" || c.oldName.length === 0 || c.typedName !== c.oldName) {
    missing.push("the typed name does not match the old datapack's name");
  }
  return missing;
}

export async function deleteOldDatapack(
  transport: MekoTransport, guard: WordsGuard, meter: UsageMeter, datapackId: string, c: DeleteConditions,
): Promise<{ status: "deleted" | "already_gone"; stage?: string }> {
  const missing = missingConditions(c);
  if (missing.length) throw new DeleteRefused(missing);
  const args = { conversation_id: freshId(), datapack_id: datapackId };
  guard.check("datapack_delete", args);
  meter.charge("datapack_delete");
  const reply = await transport.callTool("datapack_delete", args);
  const e = asError(reply);
  if (e?.code === "datapack_access_denied") return { status: "already_gone" };
  if (e) throw new Error(`Meko refused to delete the old datapack: ${e.code}${e.detail ? ` (${e.detail})` : ""}`);
  const stage = (reply as { deletion?: { stage?: string } }).deletion?.stage;
  return { status: "deleted", ...(stage ? { stage } : {}) };
}
