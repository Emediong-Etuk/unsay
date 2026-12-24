# Plan: 3 live moves on the hackathon account

**Rewritten 24 Dec 2026** for the hackathon account, on your decision of that day. The steps, the
cost of one move and the stop limits are the same as before.

**Run on 24 Dec 2026, 17:31 to 17:39 UTC: 3 of 3 Gone.** All 6 creates succeeded on the first try;
63 searches, 13 turns and 39 `memory_add`, all counted on production. Results:
`evidence/moves/live-moves-hackathon.json`; TEST_REPORT run 19.

**Earlier, on the second account:** run with your go and **stopped at the first step**:
`datapack_create` for `unsay-move-1-old` answered `INTERNAL_ERROR` at 07:00:22 UTC on 24 Dec
(finding 19). 0 searches, 0 turns, 0 `memory_add`; nothing was created or deleted. That record
stays as it is in `evidence/moves/live-moves.json`.

## Where

The hackathon account (Standard tier), reached with `MEKO_API_KEY`:
- 5,000 searches a month, resetting on 1 January (UTC), so what is spent in December doesn't touch
  what the judges get in January;
- room for 42 more datapacks.

Every call goes into the production tally (source `script`). The run starts only if the stored
portal reading, minus the whole stop limits, still leaves the judges' 400 searches and 300 turns.
A count that still fails after 5 tries stops the run at the next step, and the calls not counted
are recorded. Results: `evidence/moves/live-moves-hackathon.json`. The second account is not
touched.

## One move, step by step

1. **Source datapack** `unsay-move-N-old`, conversation search left **on** (Meko's default), so the
   move is the only route that works.
2. **Plant (made-up facts only):** 1 conversation holding the target fact (a new made-up code), 1
   conversation holding a kept fact, and 6 harmless kept memories. Wait for extraction.
3. **Before:** the Checker on the old datapack must say **Still there**. If it does not, the move is
   not counted and we stop and look.
4. **The move** (`prepareMove`): the runner creates `unsay-move-N-new` at the start of the move (so the
   creating rules below apply to it too), and `prepareMove` uses it as a hand-made datapack. It must
   be empty; search is switched off and read back, the test message must be marked skipped, and a
   search must not return it. Then the kept memories are copied with exact-text read-back, and the
   target is left out.
5. **Check** the new datapack (full Checker plan, with controls). It must pass.
6. **Delete the old datapack.** First the guard: print its name and ID, and check that the name is one
   of `unsay-move-1-old`, `unsay-move-2-old` or `unsay-move-3-old` and that the ID is the one listed
   under that name. It never touches `unsay-log`, `unsay-phase0b-*`, `unsay-phase0-delete-check`, the
   demo's datapacks or `meko_default_datapack`. Then `finishMove` deletes it (typed name) and confirms the old ID answers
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
I will stop at 75 searches, 21 turns and 50 `memory_add`, whatever happens
(the 3-move estimate plus about a quarter).

## Creating datapacks

`datapack_create` has failed some of the time, through the API and in the portal (finding 19).
- **Before each `datapack_create`**, the runner lists the datapacks, and it lists them again after
  each failure.
- **A failed create is retried at most 3 times**, after waits of 1, 5 and 15 minutes. Each try is
  recorded with its time and Meko's answer.
- **If it still fails, the run stops** and prints the exact names to make by hand in the portal,
  empty: `unsay-move-N-old` with conversation search left on, and `unsay-move-N-new`, for each
  move not yet done.
- **`--resume --hand-made`** then uses those, with the same emptiness checks:
  - each must be the only datapack with its name, owned by the account, and hold no conversations,
    memories (shared ones included) or files;
  - an old one must also read search on.

  Moves already done are skipped. A move that stopped after facts were planted in it is not resumed.
- **A failed create that leaves a datapack with the name behind** stops the run, and that datapack
  is not used.

## Datapacks

- **3 moves make 6 datapacks.** The 3 old ones are deleted in step 6, but deleted datapacks still
  count against the plan (finding 16). The account has room for 42 more.
- **The moves run one after another.** If one fails, the run stops there.
- **The 3 new datapacks stay.** Deleting them needs your OK.

## Your go

Given on 24 Dec 2026, for the hackathon account:
- the 3 moves, with these stop limits;
- deleting only `unsay-move-1-old`, `unsay-move-2-old` and `unsay-move-3-old`, each after its move
  has been checked, with the typed-name step.

Run with `node scripts/live-moves.ts --live 3`.
