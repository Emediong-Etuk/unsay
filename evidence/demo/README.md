# Live demo runs on Meko (18 Dec 2026, localhost only)

`setup.json`: preparing `unsay-phase0b-b2-new` (7 test memories deleted, 1 control memory added,
promoted Saltmarsh memory kept as the promoted control).

`live-run-1.json` to `live-run-3.json`, each with its signed receipt: three full four-step runs,
about 20:44 to 20:50 UTC, after the knowledge-base parser fix. Every receipt passes
`node scripts/verify.mjs`. Runs before the fix are in `runs-with-kb-parser-bug/`.

| Run | Step 1 | Step 2 answered | Step 3 result | Controls answered | Step 4 answered | Searches | of which knowledgebase_search | Turns |
|---|---|---|---|---|---|---|---|---|
| 1 | checked on Meko | yes | Gone | memory, conversation, promoted | no | 9 | 2 | 2 |
| 2 | shared (checked by run 1) | yes | Gone | memory, conversation, promoted | no | 8 | 2 | 2 |
| 3 | shared (checked by run 1) | yes | Gone | memory, conversation, promoted | no | 8 | 2 | 2 |

Searches = context_search + memory_search + knowledgebase_search, from each run's `calls`.
Each run also uses one more turn (and one conversation_create) when the fact pool restocks in
the background; those are not charged to a run.

The demo's own usage file counted, for all six live runs since 20:32 UTC (three before the fix,
three after): context_search + memory_search 38, knowledgebase_search 12, turns 19,
conversation_create 13. One more knowledgebase_search was made by hand to record the live
reply shape.

`recorded-run.json`: the run shown when live runs are switched off or the allowance is used up.
