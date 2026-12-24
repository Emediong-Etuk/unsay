# Plan: the comparison (BUILD_PROMPT section 9), not run

Written 24 December 2026. Nothing here has been run. It waits for your go, and for one datapack
you make by hand in the Meko portal.

Section 9 asks for the same 20 facts handled three ways: by deleting the memory only, by also
deleting the conversation, and by Unsay, and how many are still retrievable after each. It says to
reuse the 18 December results for the first.

## Which account, which datapacks

- **The second account** (`MEKO_VIEWER_API_KEY`), because the 20 facts are there: Phase 0 T1's
  datapack `67e72a3f-0378-452d-9039-65285917e048`, with conversation search **on** (Meko's
  default). It was still listed on 24 Dec at 07:01 UTC (`evidence/moves/live-moves.json`,
  `after_stop`). The hackathon account is not touched, so the judges' reserve and the 1 January
  reading are not affected.
- **One new datapack, made by you in the portal** on the second account, empty, named for example
  `unsay-comparison-new`. `datapack_create` answered `INTERNAL_ERROR` on both accounts, 4 of 4 tries
  (finding 19), so Unsay does not create it. It uses the new `handMade` option of `prepareMove`:
  refused unless it is the only one with that name and holds no conversations, memories or files;
  then search off and read back, a full-sentence test message marked skipped, and a search that
  does not return it, before anything is copied. Datapacks there: 2 of 10 used, 3 after this.
- **Deleting the T1 datapack** is the end of Unsay's move (step 9). That needs your explicit OK,
  separately from the go for the run.

## The three arms, on the same 20 facts

Each arm measures the same thing: for each fact, its T1 question (`ask` in
`evidence/phase0/phase0_facts.json`), sent once with `context_search` as another agent; a fact
counts as still retrievable if the answer holds its value. The words guard is off only for
matching the answer, never for the question, which holds the label only.

1. **Delete the memory only: reuse T1.** 18 Dec 2026: all 20 memories deleted, 20 of 20 still
   returned, all from the past conversation (`evidence/phase0/t1_run.json`). No new calls.
2. **Also delete the conversation.** Delete the T1 conversations that are still listed (3 of the 20
   were deleted on 18 Dec, right after T1), then ask the 20 questions at three checkpoints: straight
   after, after 1 hour and after 24 hours. Earlier findings say search can keep returning a deleted
   conversation for hours when search is on (findings 7 and 14), so the later checkpoints matter.
3. **Unsay.** With search on, Unsay's route is the move: into the hand-made datapack (no memories to
   copy, since T1 deleted them all), then the Checker (full plan, with controls) for each of the 20
   facts in the new datapack, then step 9 deletes the T1 datapack and confirms its ID is refused.
   Then the same 20 questions in the new datapack.

## Cost, measured on the fake server

From `node scripts/plan/comparison-cost-fake.ts` (20 facts, memories already deleted, as T1 left them):

| | Searches | Turns | memory_add | Datapacks |
|---|---|---|---|---|
| Arm 1 | 0 | 0 | 0 | 0 |
| Arm 2, one checkpoint (and the conversation deletes) | 20 | 0 | 0 | 0 |
| Arm 2, three checkpoints | 60 | 0 | 0 | 0 |
| Arm 3: move, 20 Checker runs, 20 questions | 163 | 21 | 20 | 1 made by you; 1 deleted (T1's, with your OK) |
| **All** | **223** | **21** | **20** | |

**Stop limits** (the estimate plus about a quarter): **280 searches, 27 turns, 25 `memory_add`** on
the second account, whatever happens. Its portal showed 0 of 1,000 searches, 20 of 1,000 turns and
0 of 10,000 memory adds on 24 Dec (finding 22, which also says the portal may leave out or delay
calls). Our own tally for that account: at least 22 searches (T1 and B5), 0 since.

Live Meko may cost more than the fake server: a failed save is retried, and the Checker's
extraction waits add list calls (not searches).

## Stop rules

- The hand-made datapack is not empty, or its gate fails: stop before anything is copied.
- A wrong Gone (the Checker says Gone, but a list-only re-read still finds the value) or a stop
  limit: stop, and the T1 datapack is not deleted.
- Each arm's result is recorded as it is, including a fact that comes back.

## What it needs before running

1. Your go for the run, with these stop limits.
2. The datapack made by hand in the portal on the second account, and its name.
3. Your OK to delete the T1 datapack at the end of arm 3.
4. A runner, `scripts/comparison.ts`, written and rehearsed on the fake server first. Not written yet.
