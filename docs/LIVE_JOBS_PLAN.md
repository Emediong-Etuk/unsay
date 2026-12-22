# Plan: 30 live quick-route jobs (not run, waiting for your go)

Written 22 December 2026, rewritten the same day from 50 jobs down to 30. Nothing here has been
run.

**Why 30:** you told me Meko's free allowances never reset. They are a one-time allowance for the
life of the account, per docs.mekodata.ai/reference/mcp-server/#usage-quotas. So every search we
spend now is gone for the judges too. If Meko adds searches to the account, the plan goes back to
50 jobs; the per-job numbers below do not change.

**Where:** `unsay-phase0b-b1` in account 1 (`26800a7d-a91f-4084-8f24-0a9fc14dcd92`). Conversation
search has been off there since it was made, so the quick route applies. **No new datapack.**

**Each job:**
1. Save one new made-up fact with a known seed.
2. Unsay finds it and cleans it in place.
3. The Checker (full plan, with controls) tries to get it back.
4. Record copies planted against copies found, copies removed, memories kept, time, searches,
   turns and the result.

A wrong **Gone** or a lost memory stops the run.

## Cost, measured on the fake server

From `node scripts/plan/quick-cost-fake.ts` (one job):

| Part | Searches | Turns |
|---|---|---|
| Planting the fact | 0 | 1 |
| Finder | 2 (1 `context_search`, 1 `knowledgebase_search`) | 0 |
| Remover | 0 | 1 |
| Checker | 7 (3 `context_search`, 4 `memory_search`) | 1 (the control message) |
| **One job** | **9** (8 memory searches, 1 knowledge search) | **3** |
| **30 jobs** | **270** (240 memory searches, 30 knowledge searches) | **90** |

Live Meko may need more (retried saves, read-backs). I will stop at 290 memory searches, 40
knowledge searches and 110 turns, whatever happens.

## Does it fit, with the judges' reserve kept?

The last portal figures I have are from 18 Dec. From those and the calls recorded since, about this
much is left on account 1:

| | Memory searches | Knowledge searches | Turns |
|---|---|---|---|
| Left (my tally) | about 920 | about 980 | about 900 |
| Kept for the judges | 400 | 400 | 300 |
| Free for our scripts and tests | about 520 | about 580 | about 600 |
| 30 jobs, at the stop limits above | 290 | 40 | 110 |
| **Left after the jobs, above the reserve** | **about 230** | **about 540** | **about 490** |

The roughly 230 memory searches left above the reserve also have to cover the 3 moves' before-checks
if they run on account 1 (they are planned for the second account), and any re-runs.

**These are my own tallies, not a portal reading.** Please read the usage page before I start.

## The comparison (section 9): needs a new datapack

Its third arm is Unsay on the same 20 facts in a datapack with search **on** (Meko's default).
There, Unsay has to move, so it needs one new datapack, and a deleted one keeps counting (finding
16). It waits with the moves.
