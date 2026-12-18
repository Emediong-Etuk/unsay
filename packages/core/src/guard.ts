// The outgoing guard (BUILD_PROMPT 7): every MCP and REST call is checked for the
// current job's words before it is sent. A match blocks the call. The error never
// contains the words, only the tool name.
import { Matcher } from "./matcher.ts";

export class GuardBlocked extends Error {
  readonly tool: string;
  constructor(tool: string) {
    super(`Blocked an outgoing ${tool} call because it contained the words being taken back.`);
    this.name = "GuardBlocked";
    this.tool = tool;
  }
}

export class WordsGuard {
  #matchers: Matcher[] = [];

  /** Words for the current job. Kept in memory only. */
  arm(words: string | string[]): void {
    for (const w of Array.isArray(words) ? words : [words]) this.#matchers.push(new Matcher(w));
  }

  disarm(): void {
    this.#matchers = [];
  }

  get armed(): boolean {
    return this.#matchers.length > 0;
  }

  /** Throws GuardBlocked if any part of the outgoing request contains the words. */
  check(tool: string, ...parts: unknown[]): void {
    for (const m of this.#matchers) {
      for (const p of parts) if (m.testValue(p)) throw new GuardBlocked(tool);
    }
  }
}
