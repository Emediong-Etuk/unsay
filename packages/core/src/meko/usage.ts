// Counts every Meko call by tool name and enforces a spending limit.
import { SEARCH_TOOLS, TURN_TOOLS } from "./types.ts";

export type Budget = { searches?: number; turns?: number; memoryAdds?: number };

export class BudgetExceeded extends Error {
  readonly kind: keyof Budget;
  constructor(kind: keyof Budget, used: number, limit: number) {
    super(`Spending limit reached: ${used} ${kind} used, limit ${limit}.`);
    this.name = "BudgetExceeded";
    this.kind = kind;
  }
}

export class UsageMeter {
  readonly counts: Record<string, number> = {};
  readonly budget: Budget;
  readonly #onChange: ((counts: Record<string, number>) => void) | undefined;

  constructor(budget: Budget = {}, onChange?: (counts: Record<string, number>) => void, initial: Record<string, number> = {}) {
    this.budget = budget;
    this.#onChange = onChange;
    Object.assign(this.counts, initial);
  }

  get searches(): number {
    return [...SEARCH_TOOLS].reduce((n, t) => n + (this.counts[t] ?? 0), 0);
  }
  get turns(): number {
    return [...TURN_TOOLS].reduce((n, t) => n + (this.counts[t] ?? 0), 0);
  }
  get memoryAdds(): number {
    return this.counts["memory_add"] ?? 0;
  }

  /** Call before sending. Throws BudgetExceeded and counts nothing if the call would go over. */
  charge(tool: string): void {
    const check = (kind: keyof Budget, used: number) => {
      const limit = this.budget[kind];
      if (limit !== undefined && used >= limit) throw new BudgetExceeded(kind, used, limit);
    };
    if (SEARCH_TOOLS.has(tool)) check("searches", this.searches);
    if (TURN_TOOLS.has(tool)) check("turns", this.turns);
    if (tool === "memory_add") check("memoryAdds", this.memoryAdds);
    this.counts[tool] = (this.counts[tool] ?? 0) + 1;
    this.#onChange?.({ ...this.counts });
  }
}
