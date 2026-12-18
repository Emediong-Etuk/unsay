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
