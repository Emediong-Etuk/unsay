# Plan: the comparison (BUILD_PROMPT section 9), not run

Written 24 December 2026, rewritten the same day for 20 new facts. Nothing here has been run. It
waits for your go, and for two datapacks you make by hand in the Meko portal.

20 new made-up facts, saved in a datapack with conversation search **on** (Meko's default). Then,
on the same 20 facts, one after another: delete their memories and check; delete their
conversations and check; then Unsay moves the datapack and checks. Each check reports how many of
the 20 are still retrievable.

## Which account

**The second account** (`MEKO_VIEWER_API_KEY`, Free tier). Its allowance covers the run with room
to spare (below), and the hackathon account is not touched: its tally, the judges' reserve and the
1 January reading stay as they are. The other choice is the hackathon account (Standard tier,
5,000 searches; its counters reset on 1 January): same plan, same numbers, if you prefer it.

## Which datapacks: 2, both made by you in the portal

`datapack_create` fails some of the time, through the API and in the portal (finding 19), so Unsay
creates none. You make two empty ones on the second account, for example:

1. **`unsay-comparison-old`**: leave conversation search **on**. The 20 facts are saved here. The
   runner refuses it unless it is empty, and reads the setting back as on before saving anything.
2. **`unsay-comparison-new`**: the move's new datapack, through the `handMade` option of
   `prepareMove`: refused unless it is the only one with that name and holds no conversations,
   memories or files; then search off and read back, a full-sentence test message marked skipped,
   and a search that does not return it, before anything is copied.

**Datapack count:** the second account used 2 of 10 on 24 Dec; **4 of 10** after you make these.
Step 9 deletes `unsay-comparison-old`, but deleted datapacks seem to keep counting (finding 16), so
it stays at 4 of 10. Nothing else is created or deleted.

## The steps

A **check** is the same in every arm: each fact's question, built from its label only ("What is the
…?"), sent once with `context_search` as another agent. A fact counts as still retrievable if the
answer holds its value. The words guard refuses any search holding a value.

1. **Plant.** 20 conversations in `unsay-comparison-old`, one new made-up fact each (a label and a
   new code, as in the live jobs), then wait for Meko to make memories from them and list them.
2. **Arm 1, memory only.** Delete every memory made from the 20 facts, then check once. (For
   comparison: on 18 Dec, Phase 0 T1 did this on 20 other facts, and 20 of 20 were still returned.)
3. **Arm 2, also the conversation.** Delete the 20 conversations with `conversation_delete`, then
   check straight after, after 1 hour and after 24 hours. With search on, a deleted conversation
   was still returned by search hours later (findings 7 and 14).
4. **Arm 3, Unsay.** With search on, Unsay's route is the move: into `unsay-comparison-new` (no
   memories left to copy), then the Checker (full plan, with controls) for each of the 20 facts in
   the new datapack, then step 9 deletes `unsay-comparison-old` (typed name) and confirms its ID is
   refused. Then the same check in the new datapack.

## Cost, measured on the fake server

From `node scripts/plan/comparison-cost-fake.ts`:

| | Searches | Turns | memory_add | Datapacks |
|---|---|---|---|---|
| Plant 20 facts | 0 | 20 | 0 | |
| Arm 1: delete the memories, check once | 20 | 0 | 0 | |
| Arm 2: delete the conversations, check 3 times | 60 | 0 | 0 | |
| Arm 3: move, 20 Checker runs, check once | 163 | 21 | 20 | 1 deleted (the old one) |
| **All** | **243** | **41** | **20** | 2 made by you |

**Stop limits** (the estimate plus about a quarter): **305 searches, 52 turns, 25 `memory_add`** on
the second account, whatever happens. Its portal showed 0 of 1,000 searches, 20 of 1,000 turns and
0 of 10,000 memory adds on 24 Dec (finding 22, which also says the portal may leave out or delay
calls). Our tally for that account: at least 22 searches (Phase 0 T1 and B5) and 0 since.

Live Meko may cost more: a failed save is retried, the extraction waits add list calls (not
searches), and Meko may make more or fewer than 20 memories from the 20 facts (each is recorded).

## Stop rules

- A hand-made datapack is not empty, `unsay-comparison-old` does not read search on, or the new
  one's gate fails: stop before anything is saved or copied.
- A wrong Gone (the Checker says Gone, but a list-only re-read still finds the value), a lost memory
  or a stop limit: stop, and `unsay-comparison-old` is not deleted.
- Each check is recorded as it is, including a fact that comes back.
- The 24-hour check of arm 2 means the run spans two days: the runner saves after each step and
  carries on with `--resume`.

## What it needs before running

1. Your go for the run, with these stop limits, and for step 9 deleting `unsay-comparison-old`.
2. The two datapacks made by hand on the second account, and their names.
3. A runner, `scripts/comparison.ts`, written and rehearsed on the fake server first. Not written yet.
