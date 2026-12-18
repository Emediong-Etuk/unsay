// Choosing the removal route (BUILD_PROMPT 6.4). Kept in one small module so a third
// route ("delete the conversation") can be added if Meko fixes conversation deletion.
//
// Meko has no tool that says whether old messages are in the search index, so we ask
// the search:
//  - If context_search, conversations only, returns any message for the label or for
//    three questions built from the datapack's own conversation subjects: move.
//  - If conversation search is off, and none come back: clean in place.
//  - Unsure: move.
import { Matcher } from "./matcher.ts";
import type { MekoReader } from "./meko/client.ts";
import { AGENTS } from "./meko/types.ts";
import type { ConversationSummary } from "./meko/types.ts";
import { passages } from "./finder.ts";

export type Route = "clean_in_place" | "move";

export type RouteDecision = {
  route: Route;
  /** Plain words for the user and the Why page. */
  reason: string;
  evidence: { optOut: boolean | null; conversations: number; labelSearchHits: number; probeQuestions: number; probeHits: number | null };
};

/** Up to three questions from the datapack's own conversation subjects, never containing the words. */
export function probeQuestions(conversations: ConversationSummary[], m: Matcher): string[] {
  const out: string[] = [];
  for (const c of conversations) {
    // Prefer the first message: titles are often too short to make a question.
    const subject = [c.first_message, c.title].find((x) => !!x && x.trim().length >= 8 && !m.test(x)) ?? "";
    if (!subject) continue;
    const q = subject.replace(/\s+/g, " ").split(" ").slice(0, 12).join(" ");
    if (q.length >= 8 && !out.includes(q)) out.push(q);
    if (out.length === 3) break;
  }
  return out;
}

export async function probeIndex(r: MekoReader, datapackId: string, questions: string[]): Promise<number | null> {
  let hits = 0;
  for (const q of questions) {
    const res = await r.contextSearch(datapackId, q, { forceSource: "conversation", agentId: AGENTS.finder });
    if (!res.ok) return null;
    hits += passages(res.value).filter((p) => p.source === "conversation").length;
  }
  return hits;
}

export function chooseRoute(e: RouteDecision["evidence"]): RouteDecision {
  if (e.labelSearchHits > 0) {
    return { route: "move", reason: "Meko's search still returns this from a past conversation, and nothing removes a message from Meko's search index except deleting the datapack. So the safe fix is to move to a fresh datapack.", evidence: e };
  }
  if (e.probeHits !== null && e.probeHits > 0) {
    return { route: "move", reason: "Past conversations in this datapack are in Meko's search index. Nothing removes them from there except deleting the datapack, so the safe fix is to move to a fresh datapack.", evidence: e };
  }
  if (e.optOut === true && (e.conversations === 0 || (e.probeHits === 0 && e.probeQuestions > 0))) {
    return { route: "clean_in_place", reason: "Conversation search is off for this datapack and no past conversation comes back from search, so we can clean this in place.", evidence: e };
  }
  if (e.optOut !== true) {
    return { route: "move", reason: "Conversation search is on for this datapack (Meko's default), so past messages may be in Meko's search index, which nothing but deleting the datapack clears. The safe fix is to move to a fresh datapack.", evidence: e };
  }
  return { route: "move", reason: "We could not confirm that past conversations are out of Meko's search index, so we take the safe route and move to a fresh datapack.", evidence: e };
}

/**
 * What a datapack will need, said before any search: from datapack_list and
 * datapack_describe only (neither counts as a search). The real route is still chosen
 * per fact by chooseRoute once Unsay has looked.
 */
export type RouteHint = { kind: "quick" | "quick_or_move" | "cant_fix" | "check_only" | "unknown"; label: string; reason: string };

export function routeHint(d: { name: string; grant: string; optOut: boolean | null; ownedCount: number }): RouteHint {
  if (d.grant !== "owner") {
    return { kind: "check_only", label: "Check only", reason: "Shared with you. Unsay can look for copies, but only the owner can remove them." };
  }
  if (d.optOut === true) {
    return { kind: "quick", label: "Quick fix", reason: "Conversation search is off, so copies can be cleaned where they are." };
  }
  if (d.name === "meko_default_datapack" || d.ownedCount <= 1) {
    const why = d.name === "meko_default_datapack" ? "Meko does not allow deleting the default datapack" : "it is your only datapack, and Meko does not allow deleting the last one";
    return { kind: "cant_fix", label: "Can't be fully fixed", reason: `Memories can be removed, but a message that reached conversation search can only leave by moving the datapack, and ${why}.` };
  }
  if (d.optOut === false) {
    return { kind: "quick_or_move", label: "Quick fix, or a move", reason: "Conversation search is on. Memories are removed in place. If the fact is in a past conversation, Unsay moves the datapack, which uses one of your datapacks." };
  }
  return { kind: "unknown", label: "Unsay will check", reason: "Meko did not say whether conversation search is on." };
}
