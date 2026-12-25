// What a visitor sees when something fails. Messages written for visitors pass through as they
// are; anything else (a file path, a database or network error) becomes a plain line, and its
// detail goes to the server log only. Found on the hosted site on 25 Dec 2026: a missing .env
// showed "ENOENT: no such file or directory, open '/opt/render/project/src/.env'" to visitors.
import { BudgetExceeded, DeleteRefused, GuardBlocked } from "@unsay/core";

/** A message written for visitors: safe to show as it is. */
export class PublicError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PublicError";
  }
}

export const OUR_SIDE = "Something went wrong on our side.";

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The line to show for an error. Anything not written for visitors is logged on the server
 * (with `redact`, such as the exact words of a scan, replaced) and `fallback` is shown instead.
 */
export function shown(e: unknown, fallback: string, where: string, redact: string[] = []): string {
  // Core errors whose messages are written for people and never hold the words or a path.
  if (e instanceof PublicError || e instanceof BudgetExceeded || e instanceof DeleteRefused || e instanceof GuardBlocked) return e.message;
  let detail = e instanceof Error ? (e.stack ?? `${e.name}: ${e.message}`) : String(e);
  for (const w of redact) if (w) detail = detail.replace(new RegExp(escape(w), "gi"), "[the words]");
  console.error(`[unsay] ${where}: ${detail}`);
  return fallback;
}
