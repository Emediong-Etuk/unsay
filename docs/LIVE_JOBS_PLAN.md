# Plan: 50 live quick-route jobs (approved 22 Dec 2026; run 22 to 23 Dec, results in evidence/jobs/live-jobs.json and TEST_REPORT run 12)

Written 22 December 2026, cut from 50 jobs to 30 that day, and back to 50 the same evening.

**Why 50 again:** the Meko portal, read at 21:19 UTC on 22 Dec, showed the hackathon account's
limits raised to 5,000 memory searches, 5,000 knowledge searches and 10,000 turns, with all three
counters at 0 (`evidence/MEKO_FINDINGS.md`, finding 21). That reading is stored with `npm run
set-allowance`, and the one tally counts from it. The per-job numbers below did not change.

**Go:** given on 22 Dec, on condition that every margin below is positive, which they are. The go
covers these 50 jobs, as described here, with these stop limits, and nothing else.

**Where:** `unsay-phase0b-b1` in account 1 (`26800a7d-a91f-4084-8f24-0a9fc14dcd92`). Conversation
search has been off there since it was made, so the quick route applies. **No new datapack.**

**Each job** (`scripts/live-jobs.ts`):
1. Save one new made-up fact, a label and a code, with a known seed: one turn. Then wait 20
   seconds for Meko to extract memories from it.
2. List the datapack's memories, so a lost memory can be seen afterwards (listing is not a search).
3. Unsay finds it (Finder, with its searches) and cleans it in place (quick route, with the seed).
4. The Checker, full plan with controls, tries to get it back.
5. A list-only re-read of every memory and conversation (no search) looks for the code again.
6. Record copies planted against copies found, copies removed, memories kept, time, searches,
   turns and the result, with a signed receipt.

**The code never goes into a search, a file, a log or the evidence.** It exists only in the
script's memory, and the words guard is armed with it, so a search containing it is refused
before it is sent.

**A wrong Gone or a lost memory stops the run.**
- **Wrong Gone:** the Checker says Gone, but step 5 still finds the code.
- **Lost memory:** a memory that did not hold the code was listed in step 2 and is gone afterwards.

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

## Stop limits

Live Meko may need more (retried saves, read-backs). The run stops at **480 memory searches, 60
knowledge searches and 180 turns**, whatever happens:
- the meter refuses the call that would go over, before it is sent;
- no job starts unless twice the measured cost of a job still fits (16 memory searches, 2
  knowledge searches, 6 turns).

"Memory searches" are `context_search` and `memory_search`; "knowledge searches" are
`knowledgebase_search`; turns are `conversation_add_message`. Every call also goes into the one
production tally (source `script`), so the live demo's floor sees it.

## Does it fit, with the judges' reserve kept?

From the portal reading of 22 Dec, 21:19 UTC (0 used since then by the usage log):

| | Memory searches | Knowledge searches | Turns |
|---|---|---|---|
| Left (portal) | 5,000 | 5,000 | 10,000 |
| Kept for the judges | 400 | 400 | 300 |
| 50 jobs, at the stop limits | 480 | 60 | 180 |
| **Left after the jobs, above the reserve** | **4,120** | **4,540** | **9,520** |

After the jobs, you read the portal again, and `evidence/TEST_REPORT.md` records the difference
between that reading and our tally.

## The comparison (section 9): needs a new datapack

Its third arm is Unsay on the same 20 facts in a datapack with search **on** (Meko's default).
There, Unsay has to move, so it needs one new datapack, and a deleted one keeps counting (finding
16). It waits with the moves.
