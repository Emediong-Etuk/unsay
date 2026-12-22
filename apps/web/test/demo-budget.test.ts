import { test } from "node:test";
import assert from "node:assert/strict";
import { budgetAllows, inFlightCount, FLOOR, RUN_COST, RESERVATION_MS } from "../lib/demo-budget.ts";

test("25 visitors starting at once: only the runs that fit above the floor start", () => {
  // Room for exactly 3 runs above the floor.
  const left = { searches: FLOOR.searches + 3 * RUN_COST.searches, kbSearches: FLOOR.searches + 3 * RUN_COST.kbSearches, turns: FLOOR.turns + 3 * RUN_COST.turns };
  let pending = 0;
  let started = 0;
  // Each start checks, then reserves before its first await (the server is single-threaded).
  for (let v = 0; v < 25; v++) if (budgetAllows(left, pending)) { pending++; started++; }
  assert.equal(started, 3);
  const worst = { searches: left.searches - started * RUN_COST.searches, turns: left.turns - started * RUN_COST.turns };
  assert.ok(worst.searches >= FLOOR.searches && worst.turns >= FLOOR.turns, "the floor holds even if every run spends its full cost");
});

test("without reservations the same 25 would all pass: the reason for this rule", () => {
  const left = { searches: FLOOR.searches + 3 * RUN_COST.searches, kbSearches: 999, turns: 999 };
  assert.equal(Array.from({ length: 25 }, () => budgetAllows(left, 0)).filter(Boolean).length, 25);
});

test("finished or expired runs stop holding a reservation", () => {
  const now = Date.parse("2026-12-22T15:00:00Z");
  const at = (msAgo: number) => new Date(now - msAgo).toISOString();
  const runs = [{ createdAt: at(1000) }, { createdAt: at(1000), step4: {} }, { createdAt: at(RESERVATION_MS + 1) }];
  assert.equal(inFlightCount(runs, 2, now), 3);
});
