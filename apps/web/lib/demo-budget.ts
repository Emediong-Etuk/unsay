// The demo's spending rule, kept pure so it can be tested without a server.
// A run reserves its full cost when it starts, so visitors who start at the same moment
// cannot together go below the floor (the judges' reserve).

export const FLOOR = { searches: 30, turns: 10 };
/**
 * Upper bound per full run, from the hard limits of its usage meters. Searches: step 1 (1, unless
 * shared), steps 2 and 4 (2), step 3's Checker, lean plan (6). Turns: step 3 (2: the clean and the
 * control message) and an inline pool refill when the pool is empty (2: one save and one retry).
 * Was 3 turns until 22 Dec, which left out the refill's retry. Background refills reserve their own.
 */
export const RUN_COST = { searches: 9, kbSearches: 2, turns: 4 };
/**
 * unsay-log (UNSAY_LOG=on, used only once the datapack exists): one context_search for past
 * timings, and 6 decision turns per run (section 6.6). Reserved on top of RUN_COST.
 */
export const LOG_COST = { searches: 1, kbSearches: 0, turns: 6 };
export const LOG_ON = () => process.env.UNSAY_LOG === "on";
export const runCost = () => (LOG_ON() ? { searches: RUN_COST.searches + LOG_COST.searches, kbSearches: RUN_COST.kbSearches, turns: RUN_COST.turns + LOG_COST.turns } : RUN_COST);
/** A run that has not finished within this time no longer holds a reservation. */
export const RESERVATION_MS = 30 * 60_000;

export type Left = { searches: number; kbSearches: number; turns: number };

/** True if one more run fits above the floor while `inFlight` runs still hold their full cost. */
export function budgetAllows(l: Left, inFlight: number): boolean {
  const n = inFlight + 1;
  const c = runCost();
  return l.searches - n * c.searches >= FLOOR.searches
    && l.kbSearches - n * c.kbSearches >= FLOOR.searches
    && l.turns - n * c.turns >= FLOOR.turns;
}

/** Runs still holding a reservation: not finished (no step 4) and younger than RESERVATION_MS. */
export function inFlightCount(runs: Iterable<{ createdAt: string; step4?: unknown }>, pending: number, now = Date.now()): number {
  let n = pending;
  for (const r of runs) if (!r.step4 && now - Date.parse(r.createdAt) < RESERVATION_MS) n++;
  return n;
}
