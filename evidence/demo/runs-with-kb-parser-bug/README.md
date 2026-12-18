# Live demo runs 1 to 3 (18 Dec 2026, about 20:33 to 20:38 UTC): parser bug

These three runs are real and their call counts are exact. Each ended **Can't tell**, because
Unsay's reply parser (`passages()` in `packages/core/src/finder.ts`) did not read the
`chunk_text` field that Meko's live `knowledgebase_search` uses. So no knowledge-base result was
seen at all: not the promoted control, and not any copy of the words. The Checker refused to say
Gone without its control, which is the behaviour it is meant to have.

The fake Meko server used a different reply shape, so no test caught it. Fixed in the commit
after these files: the parser reads `chunk_text` and `metadata_filters.memory_id`, the fake
server now replies in the live shape, and a test uses the reply recorded from Meko. With the
fix removed, 6 tests fail.

Calls per run (from each run's `calls`):

| Run | Step 1 | Searches | of which knowledgebase_search | Turns | Pool refill charged to the run |
|---|---|---|---|---|---|
| 1 | checked on Meko | 9 | 2 | 2 | 1 turn, 1 conversation_create |
| 2 | shared (checked by run 1) | 8 | 2 | 2 | none |
| 3 | shared (checked by run 1) | 8 | 2 | 2 | none |

The demo's own usage file for the same period also counts 3 background pool refills
(3 turns, 3 conversation_create) that are not charged to any run.
