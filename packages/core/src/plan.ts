// Plain words for each copy: where it is, and what will happen to it. Used by the web app
// and the command line, so both say the same thing.
import type { Inventory } from "./finder.ts";
import type { RouteDecision } from "./route.ts";

export function placeOf(c: Inventory["copies"][number], inv: Inventory): string {
  switch (c.store) {
    case "memory": return c.author === "teammate" ? "A teammate's memory" : "Memory";
    case "promoted": return "Shared (promoted) memory";
    case "knowledge_base": return "Knowledge-base file";
    case "search_only": return "Deleted conversation, still in search";
    case "conversation": {
      const conv = inv.conversations.find((x) => x.id === c.conversationId);
      return `Past conversation${conv?.title ? `: ${conv.title}` : ""}`;
    }
  }
}

export function planFor(c: Inventory["copies"][number], route: RouteDecision, inv: Inventory): string {
  if (route.route === "move") {
    if (c.store === "memory") return c.author === "teammate" ? "Stays: only your teammate can move or delete it" : "Left behind when the rest is moved; the old datapack is then deleted";
    return "Left behind; the old datapack is then deleted";
  }
  switch (c.store) {
    case "memory": return c.author === "teammate" ? "Only your teammate can delete this. We will tell you" : "Delete this memory";
    case "promoted": return "Delete this shared memory";
    case "knowledge_base": return "Delete this file. You can upload a corrected one";
    case "search_only": return "Cannot be removed in place: it needs a move";
    case "conversation": {
      const conv = inv.conversations.find((x) => x.id === c.conversationId);
      const others = Math.max(0, (conv?.messages ?? 1) - 1);
      return `Delete the whole conversation${others ? `, including ${others} other message${others === 1 ? "" : "s"}` : ""}. Its stored copy may remain for up to an hour`;
    }
  }
}
