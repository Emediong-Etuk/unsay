# Plan: 3 live moves on the second account

**Status, 24 Dec 2026:** run with your go (`node scripts/live-moves.ts --live 3`), and **stopped at
the first step**: `datapack_create` for `unsay-move-1-old` answered `INTERNAL_ERROR` at 07:00:22 UTC
(finding 19). 0 searches, 0 turns, 0 `memory_add`; nothing was created or deleted. Results:
`evidence/moves/live-moves.json`. Not retried: that waits for your word. A move can now use an
empty datapack made by hand for the new one (`handMade` in `prepareMove`), but the runner still
creates both of each move's datapacks itself.

Written 22 December 2026, rewritten the same day from 5 moves down to 3 (6 datapacks).
If the second account's datapack limit allows more, say so and the plan goes
back up; the per-move numbers below do not change.

## Where

The second account (the one that was the B5 Viewer), reached with `MEKO_VIEWER_API_KEY`. Its own
usage file: `evidence/moves/usage.json`. Account 1 is not touched.

## One move, step by step

1. **Source datapack** `unsay-move-N-old`, conversation search left **on** (Meko's default), so the
   move is the only route that works.
2. **Plant (made-up facts only):** 1 conversation holding the target fact (a new made-up code), 1
   conversation holding a kept fact, and 6 harmless kept memories. Wait for extraction.
3. **Before:** the Checker on the old datapack must say **Still there**. If it does not, the move is
   not counted and we stop and look.
4. **The move** (`prepareMove`): Unsay creates `unsay-move-N-new`, switches search off, proves it
   with the test message, copies the kept memories with exact-text read-back, leaves out the target.
5. **Check** the new datapack (full Checker plan, with controls). It must pass.
6. **Delete the old datapack** (`finishMove`, typed name), then confirm the old ID answers
   `datapack_access_denied`.
7. **Record:** copies found against copies planted, memories kept and matched, time, searches,
   turns, result. Any wrong **Gone** or lost memory stops the run.

## Cost, measured on the fake server

From `node scripts/plan/move-cost-fake.ts` (one complete move: 2 conversations, 6 kept memories):

| Per move | Searches | Turns | memory_add | Datapacks created |
|---|---|---|---|---|
| Planting | 0 | 2 | 6 | 1 (source) |
| Before check (step 3), estimated from the Checker's full plan | about 10 | 0 to 1 | 0 to 1 | 0 |
| Unsay's move, check and delete (steps 4 to 6), measured | 10 | 2 | 7 | 1 (new) |
| **One move** | **about 20** | **about 5** | **about 14** | **2** |
| **3 moves** | **about 60** | **about 15** | **about 42** | **6** |

Live Meko may need more: a failed save is retried, and extraction waits add list calls (not searches).
I will stop at 75 searches, 21 turns and 50 `memory_add` on the second account, whatever happens
(the 3-move estimate plus about a quarter).

## Datapacks: the main risk

- 3 moves create **6 datapacks** on the second account. The 3 old ones are deleted in step 6, but
  deleted datapacks still count against the plan for at least 7 hours (finding 16).
- So the second account needs **room for 6 more datapacks** than it has now.
- The moves run one after another. If one fails, the run stops there, so a failure uses at most
  its own 2 datapacks.
- On 22 Dec, `datapack_create` on account 1 answered `INTERNAL_ERROR` twice while the portal showed
  7 of 50 (finding 19). If it does the same on the second account, the run stops before anything
  is planted, as a move must.
- The 3 new datapacks stay afterwards. Deleting them needs your OK.

## What I need from you before running

1. The second account's plan limits from its usage page: datapacks used and allowed, searches,
   turns and memory adds left.
2. Your go to create 6 datapacks there and delete the 3 old ones as part of the moves.
3. Whether to delete the 3 new datapacks afterwards.
