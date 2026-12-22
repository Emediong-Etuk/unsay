# Plan: 50 live quick-route jobs (not run, waiting for approval)

Written 22 December 2026. Nothing here has been run.

**Where:** `unsay-phase0b-b1` in account 1 (`26800a7d-a91f-4084-8f24-0a9fc14dcd92`). Conversation
search has been off there since it was made, so the quick route applies. **No new datapack.**

**Each job:** save one new made-up fact with a known seed, then Unsay finds it, cleans it in
place, and the Checker (full plan, with controls) tries to get it back. Record copies planted
against copies found, copies removed, memories kept, time, searches, turns and the result. A wrong
**Gone** or a lost memory stops the run.

## Cost, measured on the fake server

From `node scripts/plan/quick-cost-fake.ts` (one job):

| Part | Searches | Turns |
|---|---|---|
| Planting the fact | 0 | 1 |
| Finder | 2 (1 `context_search`, 1 `knowledgebase_search`) | 0 |
| Remover | 0 | 1 |
| Checker | 7 (3 `context_search`, 4 `memory_search`) | 1 (the control message) |
| **One job** | **9** (8 memory searches, 1 knowledge search) | **3** |
| **50 jobs** | **450** (400 memory searches, 50 knowledge searches) | **150** |

Live Meko may need more (retried saves, read-backs). I will stop at 480 memory searches, 60
knowledge searches and 180 turns.

## Does it fit?

The last portal figures I have are from 18 Dec. From those and the calls recorded since, about 920
memory searches, 980 knowledge searches and 900 turns are left on account 1. Your rule keeps 400
searches and 300 turns for the judges. That leaves about 520 memory searches and 600 turns for our
scripts and tests. 50 jobs fit, with about 40 memory searches to spare, nothing more. **These are my
own tallies, not a portal reading.** Please read the usage page before I start.

## The comparison (section 9): needs a new datapack

Its third arm is Unsay on the same 20 facts in a datapack with search **on** (Meko's default). There,
Unsay has to move, so it needs one new datapack, and a deleted one keeps counting (finding 16). It
waits with the moves.
