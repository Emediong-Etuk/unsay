# Test report

Every run is listed, newest first. Failures are listed even when fixed.

## Run 1: core (Meko client, guard, matcher, fake Meko)

- **Date:** 18 December 2026
- **Commit:** `96709b0`
- **Command:** `npm run typecheck && npm test` (Node 26.13.0, Windows 11)
- **Result:** typecheck clean. 49 tests, 49 passed, 0 failed.

| File | Tests | Passed |
|---|---|---|
| `packages/core/test/matcher.test.ts` | 10 | 10 |
| `packages/core/test/matcher.property.test.ts` | 2 | 2 |
| `packages/core/test/guard-client.test.ts` | 10 | 10 |
| `packages/core/test/fake-meko.test.ts` | 27 | 27 |

**Matcher property tests (seeded, repeatable):**
- 10,000 generated copies of the words, put through 13 transformations: spaces, dashes, case, line breaks, full-width, Cyrillic look-alikes, zero-width characters, JSON escapes, URL encoding, and mixed. **0 missed.**
- 10,000 generated near misses (one character changed or removed, same transformations). 9,815 were checked; 185 were skipped because the change recreated the words (a case-only change, for example). **0 false matches.**

**Fake Meko:** one or more tests for each of findings 1 to 4, 6 and 8 to 13, Phase 0 T1, T4, R1, R2 and R3, traps 4, 5, 7 and 8, and the section 9 faults (a store failing silently, delayed deletes, "deleted" without deleting, totals changing while paging, a save accepted but not written, `memory_is_promoted`, `agent_id_mismatch`, `read_only_access`, quota, rate limit, datapack limit counting deleted datapacks, an item coming back).

**Checking the tests can fail:** two bugs were planted in the fake server, one at a time. Making `context_search` return promoted memories failed exactly the finding 8 test. Making `conversation_get` ignore `agent_id` failed exactly the finding 1 test. Both were then removed, and all 27 passed again.

**Failures during development, fixed:**
- `fast-check` has no default export under Node's ES module loader. The import was changed to `import * as fc`.
- The first "no false matches" property test used random text that almost never resembles the words, so it proved little. It was replaced by the near-miss test above.

## Run 2: Finder, Remover (quick route and move), crash recovery

- **Date:** 18 December 2026
- **Commit:** `3757965`
- **Command:** `npm run typecheck && npm test` (Node 26.13.0, Windows 11). Against the fake Meko server only; no live Meko calls.
- **Result:** typecheck clean. 75 tests, 75 passed, 0 failed.

| File | Tests | Passed |
|---|---|---|
| Run 1 files (unchanged) | 49 | 49 |
| `packages/core/test/finder-route.test.ts` | 7 | 7 |
| `packages/core/test/remover.test.ts` | 10 | 10 |
| `packages/core/test/move.test.ts` | 9 | 9 |

**What the new tests check:**
- Finder lists every copy: private and promoted memories, stored messages, a knowledge-base file, and a deleted conversation that only search still returns. Previews and keys never hold the words. A store that fails reads "Can't tell"; totals that change while paging are read again.
- Route: a search hit, or past conversations in the index, means a move; search off with no hits means clean in place; unsure means a move.
- Quick route: saves that answer "accepted" but are lost are caught by reading back (two lost, clean on the third try); five lost gives "Hidden, not erased". A teammate's memory is "Waiting on someone else". Only approved copies are touched; a changed approved list is refused.
- Move: the new datapack passes the three-part gate before anything is copied; when `memory_add` rewrites text, `memory_update` restores it exactly; the original date is kept in metadata. If Meko refuses to create the datapack, the move stops and nothing changes. Step 9 refuses unless all four conditions hold, and each one alone blocks it.
- `datapack_delete` appears in one source file only (`move-delete.ts`), and `memory_delete_all` in none.
- **Crash recovery:** the job was stopped after every recorded step, then resumed. Quick route: 12 crash points, every one ended clean and the original text was never written again. Move: 23 crash points, every one ended with exactly one new datapack and exact copies, with no duplicates.

**Failures during development, fixed:**
- The move recorded every old memory in the job file, including the one holding the words. The "job store never holds the words" check caught it; now only memories without the words are recorded.
- The Finder counted the conversation list's `first_message` as a separate copy. It is a view of the first message (finding 2), so it is no longer counted twice.
- Probe questions were built from conversation titles that were too short to search with. They now prefer the first message.

## Run 3: Checker, receipt, offline verify script

- **Date:** 18 December 2026
- **Commit:** `ed82a82`
- **Command:** `npm run typecheck && npm test` (Node 26.13.0, Windows 11). Against the fake Meko server only; no live Meko calls.
- **Result:** typecheck clean. 94 tests, 94 passed, 0 failed.

| File | Tests | Passed |
|---|---|---|
| Run 2 files (`fake-meko.test.ts` now has 28, with finding 15) | 76 | 76 |
| `packages/core/test/checker.test.ts` | 12 | 12 |
| `packages/core/test/receipt.test.ts` | 6 | 6 |

**What the new tests check:**
- Checker: Still there before removal, Gone after it, with every control found. Meko saying "deleted" without deleting is still found. A failing search store, or a missing control, gives Can't tell, never Gone. A promoted copy is missed by `context_search` but found by `knowledgebase_search` (finding 8), and is Gone after the REST delete, checked with a promoted control. A deleted knowledge-base file reaches "No agent search returned it" at best. With search off and no seed, the deleted conversation is Hidden, not erased at 30 minutes and Gone at 70 (B8). With search on, a deleted conversation that left the list is still found by search (B6). A teammate's memory is Waiting on someone else. After a move the new datapack passes and step 9 runs. The Checker sends no words and its client has no delete methods.
- Receipt: a real job's receipt (fake server) verifies in core and in `scripts/verify.mjs`, and holds no words and no raw IDs. The label appears only when allowed. A changed field, a result that does not follow from its checks (even when signed), and a wrong key are each caught. Re-checks link by hash; words returning give "It came back"; a broken chain is caught. `verify.mjs` and core agree on all 120 combinations of the result table.

**Checking the tests can fail:** two bugs were planted in the Checker, one at a time. Removing the control rule failed 2 tests. Checking promoted memories with `context_search` instead of `knowledgebase_search` failed the finding 8 test. Both were then removed.

**Failures during development, fixed:**
- The table test expected 90 combinations; there are 120. `verify.mjs` agreed with core on all of them; only the expected count was wrong.
