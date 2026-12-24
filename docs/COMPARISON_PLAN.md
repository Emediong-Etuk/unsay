# Plan: the comparison (BUILD_PROMPT section 9)

Written 24 December 2026, rewritten the same day for 20 new facts, then moved to the hackathon
account on your decision of that day. Your go was given then, with the stop limits below. The runner
is `scripts/comparison.ts`, rehearsed on the fake server first.

20 new made-up facts, saved in a datapack with conversation search **on** (Meko's default). Then,
on the same 20 facts, one after another: delete their memories and check; delete their
conversations and check; then Unsay moves the datapack and checks. Each check reports how many of
the 20 are still retrievable.

## Which account

**The hackathon account** (`MEKO_API_KEY`, Standard tier: 5,000 searches a month, resetting on
1 January, so what is spent in December doesn't touch what the judges get in January). Every call
goes into the production tally (source `script`). The run starts only if the stored portal
reading, minus the whole stop limits, still leaves the judges' 400 searches and 300 turns.

## Which datapacks: 2

1. **`unsay-comparison-old`**, conversation search left **on**. The 20 facts are saved here.
2. **`unsay-comparison-new`**: the move's new datapack, used through the `handMade` option of
   `prepareMove`. It must be empty; then search is switched off and read back, a full-sentence test
   message must be marked skipped, and a search must not return it, before anything is copied.

**How they are made:** the runner creates both at the start, with the rules of
`docs/LIVE_MOVES_PLAN.md`:
- it lists the datapacks before each `datapack_create` and after each failure;
- it retries a failed create at most 3 times, after waits of 1, 5 and 15 minutes;
- if it still fails, it stops and names the datapacks to make by hand;
- `--resume --hand-made` then uses those. Each must be the only one with its name, owned and
  empty, and the old one must read search on.

**Datapack count:** 2 more on the hackathon account, which has room for 42. Step 9 deletes
`unsay-comparison-old` after the guard: its name and ID are printed, and the name must be
`unsay-comparison-old`, with the ID the one listed under it. Nothing else is deleted.

## The steps

A **check** is the same in every arm: each fact's question, built from its label only ("What is the
…?"), sent once with `context_search` as another agent. A fact counts as still retrievable if the
answer holds its value. The words guard refuses any search holding a value.

1. **Plant.** 20 conversations in `unsay-comparison-old`, one new made-up fact each (a label and a
   new code, as in the live jobs), then wait for Meko to make memories from them and list them.
2. **Arm 1, memory only.** Delete every memory made from the 20 facts, then check once. (For
   comparison: on 18 Dec, Phase 0 T1 did this on 20 other facts, and 20 of 20 were still returned.)
3. **Arm 2, also the conversation.** Delete the 20 conversations with `conversation_delete`, then
   check straight after and after 1 hour. There is no 24-hour check (decided 24 Dec): the codes
   live only in the runner's memory, so the whole run must finish in one process. Findings 7, 13
   and 14 already cover search returning deleted conversations for almost 4 hours.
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
| Arm 2: delete the conversations, check 2 times | 40 | 0 | 0 | |
| Arm 3: move, 20 Checker runs, check once | 163 | 21 | 20 | 1 deleted (the old one) |
| **All** | **223** | **41** | **20** | 2 |

**Stop limits** (the earlier estimate of 243 plus about a quarter, kept as agreed): **305 searches, 52 turns, 25 `memory_add`**,
whatever happens. The move starts only if arm 3's cost plus a quarter (204 searches, 27 turns, 25
`memory_add`) still fits.

Live Meko may cost more: a failed save is retried, the extraction waits add list calls (not
searches), and Meko may make more or fewer than 20 memories from the 20 facts (each is recorded).

## Stop rules

- A hand-made datapack is not empty, `unsay-comparison-old` does not read search on, or the new
  one's gate fails: stop before anything is saved or copied.
- A wrong Gone (the Checker says Gone, but a list-only re-read still finds the value), a lost memory
  or a stop limit: stop, and `unsay-comparison-old` is not deleted.
- Each check is recorded as it is, including a fact that comes back.
- **The codes are never written down, so the whole run is one process** (about an hour and a half,
  most of it the 1-hour wait in arm 2). It saves after each step.
  - If it stops after the facts are planted, the checks left cannot be done afterwards, and the
    record says so.
  - `--resume` carries on only from a stop before anything was planted (a create that kept
    failing).
- **Before the move**, a memory in `unsay-comparison-old` that holds a code again stops the run.

## Running it

`node scripts/comparison.ts --live`, which writes `evidence/comparison/comparison.json`.
