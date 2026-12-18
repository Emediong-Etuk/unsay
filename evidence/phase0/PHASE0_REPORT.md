# Phase 0 results, 18 December 2026

All facts were made up. Calls were made through the Meko connector in Claude, against live Meko Cloud.

| Test | Result | Rule set beforehand | Outcome |
|---|---|---|---|
| T1: delete the memory, then ask as another agent | 20 of 20 facts still returned, all from the past conversation. Memory list: 0 | 15 or more means go | Passed |
| T4: delete the conversation, then keep checking | 2 of 2 still returned after 30 minutes. Both could still be opened in full | Still returned after 30 minutes means stop | **Stopped, then tested other routes** |

## Removal routes tested afterwards

| Test | Result |
|---|---|
| R1: save the same message again with the words taken out | Stored conversation cleaned, but search still returned the original after 11 minutes. **Does not work** once a message is indexed |
| R2: delete the whole datapack | Search and read were refused at once. Meko showed the data removal as queued. **Works** (1 of 1) |
| R3: switch conversation search off before saving anything, then clean the message and delete its memory | The value was gone from search, memories and the stored conversation. **Works** (1 of 1) |

The two conversations deleted in T4 were still listed 54 minutes later.

**Decision:** go ahead with a narrower design, if Phase 0B repeats R3 on 10 facts and a full move works.

## Details

- **T1** ran in datapack `67e72a3f-0378-452d-9039-65285917e048`, about 12:20 to 12:25 UTC. Match quality after deletion: 17 high, 3 mid.
- In the same datapack, 3 conversations were then deleted. All 3 were returned straight away. One was searched again about 40 seconds later and was returned. That check was cut short.
- **T4** ran in datapack `7840ba73-267b-4dfc-9ce9-ffe66c725e4f`. Deleted at 12:32:52 UTC, last checked at 13:03:07 UTC. `conversation_delete` answered `deleted` both times.
- One minute after the conversations were deleted, the memories made from them were still listed too.
- Meko's open-source local server removes a conversation's messages when the conversation is deleted, so Cloud behaved differently in this test.

## What this does not show

- Whether the conversations disappear later than 30 minutes.
- Whether a different person on the same datapack can see them. Both agents used one account.
- Whether wording that differs more from the original also finds the facts. The questions reused the same subject words.
- R2 and R3 were each run once.
- T2, T3 and T5 to T9 were not run. Phase 0B in the build prompt replaces them.

Raw data: `phase0_facts.json`, `t1_run.json`, `t4_run.json`, `r_run.json`.
