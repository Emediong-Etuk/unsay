# Slides (8)

Each slide has a title, 2 to 4 short lines, the one number it shows with its evidence file, and
its picture. Every number comes from a file in `evidence/` or `docs/`. No .pptx: these are the
words and pictures to lay out.

---

## 1. Deleted, and still read 3 hours 49 minutes later

- The owner deleted a conversation with `conversation_delete`.
- A teammate's agent then asked a question and got the code back.
- The conversation was not even in the teammate's list.

**Number:** 3 hours 49 minutes (deleted 12:32:52 UTC, read 16:22:24 UTC, 18 Dec 2026).
**Evidence:** `evidence/phase0b/b5_result.json` and `evidence/phase0/t4_run.json`; finding 13 in
`docs/MEKO_FINDINGS.md`.
**Picture:** `evidence/design/picture-after-delete-1440.png`.

---

## 2. Three routes, the same 20 facts

- 20 new made-up facts, saved through a Meko agent, in a datapack with conversation search on.
- Each route in turn on the same facts, asking for every fact after each step.
- Deleting the memories and then the conversations left all 20 retrievable, an hour later too.
  After Unsay's move, none.
- The same on 18 Dec 2026 with 20 other facts: memories deleted, 20 of 20 still read back
  (`evidence/phase0/t1_run.json`).

**Number:** Memories deleted: 20 of 20. Conversations also deleted: 20 of 20. 1 hour later: 20 of 20. After Unsay: 0 of 20. (Still retrievable, measured 24 Dec 2026.)
**Evidence:** `evidence/comparison/comparison-2.json` (TEST_REPORT run 20; the plan is
`docs/COMPARISON_PLAN.md`).
**Its own line, under the chart (not a fifth bar):** A day later it still held: on the first run's 20 facts, 24.5 hours after the conversations were deleted, 20 of 20 were still retrievable (`evidence/comparison/comparison-24h.json`, run 22).
**Picture:** a bar chart with four bars of 20, 20, 20 and 0, in that order, labelled "Memories
deleted", "Conversations also deleted", "1 hour later" and "After Unsay". The axis is facts still
retrievable, 0 to 20. The first three bars are one muted color; the Unsay bar is the accent color
and, at 0, shows as a baseline mark with its "0" label. Each bar carries its value.

---

## 3. Why it can only be done on Meko

- Meko lets a datapack switch conversation search off, and Unsay reads that setting.
- With search off, a delete sticks, so Unsay cleans in place.
- With search on, Unsay moves the kept memories to a fresh datapack instead.

**Number:** the stored copy was gone in 4 of 4 samples with search off (under 1 minute, by
15 minutes twice, between 30 and 60 minutes once).
**Evidence:** `evidence/phase0b/b8_state.json` and `evidence/phase0b/b8x_state.json`.
**Picture:** diagram. A fork labelled "conversation search?". The "off" branch goes to "clean in
place". The "on" branch goes to "move to a fresh datapack, then delete the old one".

---

## 4. Unsay: say what to take back

- You give what it is about and, in a hidden box, the exact words.
- It finds every copy, in every store.
- It removes only the copies you approve, then shows you a receipt.

**Number:** 25 of 25 visitors at once finished with a receipt, and 25 of 25 tries to read
another visitor's run were refused (fake Meko server, 2.8 seconds).
**Evidence:** `evidence/load/load-fake.json`.
**Picture:** `evidence/design/demo-done-1440.png`.

---

## 5. How it works

- Finder: lists every memory, conversation and knowledge copy, and compares the words locally.
  The words are never sent to Meko.
- Remover: cleans in place with the message's seed, or moves.
- A move copies each kept memory and reads it back, to check it word for word.

**Number:** 7 of 7 copies matched the original text exactly after a move.
**Evidence:** `evidence/phase0b/restore_result.json`.
**Picture:** diagram of three boxes in a row: Finder, then Remover, then Checker. Under them, one
line: "the words stay on this computer".

---

## 6. Gone has to be earned

- A separate Checker agent asks again, from fresh sessions.
- It also saves a control fact in each store. An empty answer counts only if the control came
  back.
- The receipt is signed with Ed25519 and can be checked offline with one script.

**Number:** 3 of 3 live demo runs Gone, with every control answered and every receipt verified.
**Evidence:** `evidence/demo/live-run-1.json`, `live-run-2.json` and `live-run-3.json`, with
their `-receipt.json` files (signing key `affeae69d896a2a9`).
**Picture:** a receipt from `evidence/demo/live-run-1-receipt.json` beside the output of
`node scripts/verify.mjs`, with the signature check and the result highlighted.

---

## 7. Results

- Every test runs against a fake Meko server, so anyone can repeat it.
- The leak test scans every stored file and the server log for the words.
- `npm run evidence` recalculates every README number from the raw files.

**Number:** 207 tests passed, 0 failed (159 Node, including the Postgres store, plus 16 browser
tests in each of Chrome, Firefox and WebKit).
**Evidence:** `evidence/TEST_REPORT.md` (the Results table, with each run's command, date and commit).
**Picture:** the Results table from `evidence/TEST_REPORT.md`.

---

## 8. Limits and next steps

- Unsay's own log datapack, `unsay-log`, was adopted on 24 Dec 2026, after `datapack_create` had
  failed (finding 19). The learning, receipts and the Why page can now run live once `UNSAY_LOG` is
  switched on; until then they are tested on the fake server. AMP answers 404.
- Hosted on Render's free plan at https://unsay-w2no.onrender.com, with the live demo on since 25 Dec
  2026 (first hosted run Gone). After the 1 January reset: a fresh portal reading and set-allowance
  again. GitHub Actions re-checks stay off until the repo is public.
- Done: 50 live quick-route jobs, 48 Gone on the first try and 49 after one follow-up, 0 memories lost (`evidence/jobs/live-jobs.json`).
- Done since: 3 live moves, 3 of 3 Gone (`evidence/moves/live-moves-hackathon.json`), and the comparison (slide 2).

**Number:** 22 findings written up for Meko.
**Evidence:** `docs/MEKO_FINDINGS.md` (findings 1 to 22; 19 is the log datapack, 20 is AMP, 21 the raised limits, 22 the portal's usage counters).
**Picture:** a list of the findings, with 13 (slide 1), 19 and 20 marked.
