# Unsay

**Take it back. Everywhere your agents kept it.**

## The problem

On 18 December 2026, a teammate's agent read a conversation 3 hours 49 minutes after its owner
deleted it, and the conversation wasn't in the teammate's list.

The owner deleted the conversation with Meko's `conversation_delete` at 12:32:52 UTC. At
16:22:24 UTC, a second account with Viewer access asked `context_search` from a fresh session and
got the made-up gate code back. That conversation was not in the Viewer's `conversation_list`.
1 of 1, in a test datapack with made-up facts. Evidence: [`evidence/phase0b/b5_result.json`](evidence/phase0b/b5_result.json),
finding 13 in [`docs/MEKO_FINDINGS.md`](docs/MEKO_FINDINGS.md).

On 24 December 2026 we tried each route on 20 new made-up facts, one after another, and asked for
every fact after each step:

| Step | Still retrievable |
|---|---|
| Memories deleted | 20 of 20 |
| Conversations also deleted, straight after | 20 of 20 |
| Conversations also deleted, after 1 hour | 20 of 20 |
| After Unsay's move | 0 of 20 |

Live Meko Cloud, one test datapack with conversation search on. Evidence:
[`evidence/comparison/comparison-2.json`](evidence/comparison/comparison-2.json) (TEST_REPORT, run 20).

A day later it still held: on the first run's 20 facts, 24.5 hours after the conversations were deleted, 20 of 20 were still retrievable ([`comparison-24h.json`](evidence/comparison/comparison-24h.json), run 22).

Earlier on 18 December we saved 20 made-up facts through one Meko-connected agent and deleted every
memory of them, and another agent could still read back 20 of 20, because the original conversation
stays searchable ([`evidence/phase0/PHASE0_REPORT.md`](evidence/phase0/PHASE0_REPORT.md), T1).

## See it

![The four demo steps, finished: the agent answers, Unsay takes the fact back, the Checker finds nothing](evidence/design/demo-done-1440.png)

**Live site:** [unsay-w2no.onrender.com](https://unsay-w2no.onrender.com). The live demo is on there since 25 Dec 2026:
each step is a real Meko call, on made-up facts. When its allowance runs low it shows the recorded run
instead. It is on a free host: the first visit after a quiet spell takes about a minute.

*A still for now. The short animation, both videos and the slides come later.*

## What Unsay does

You say what to take back. Unsay finds every copy in a Meko datapack and removes it by a route that
works for that datapack: cleaning in place where conversation search was off, or moving to a fresh
datapack where it was on. Then a separate Checker agent tries to get it back, and you get a signed
receipt that says **Gone** only when the Checker's control facts were found and the words were not.

## Run it in 5 minutes

Node 24 or later. The same commands work in CMD, PowerShell and bash. No Meko account needed: the
site runs against a built-in fake Meko server.

```
git clone https://github.com/Emediong-Etuk/unsay.git
cd unsay
npm install
npm run demo        # builds once, then http://localhost:3000 (Ctrl+C to stop)
npm test            # the tests, against the fake Meko server
npm run evidence    # checks every number in this README against the raw files
```

Command line on your own datapack, from the repo folder (`scan` only reads):

```
npm run unsay -- scan --datapack <name> --about "<what it is about>"
```

It asks for the exact words in a hidden prompt, never as an argument. Your Meko API key is read
from a `.env` file in the repo folder (`MEKO_API_KEY=...`) or asked for in a hidden prompt; never
put it on the command line. Use `npm run unsay` rather than `npx`: there is no `unsay` package on
npm, and `npx` would fetch whatever package takes that name.

With live Meko (the owner's setup: the production database's `DATABASE_URL` in `.env.live`):

```
npm run live                  # live Meko, production database, live demo off
npm run live -- --demo-on     # the live demo on, which spends the account's allowance
npm run set-allowance -- --searches N --kb N --turns N   # store a Meko portal reading
```

Everything that uses the hackathon account adds to one tally in that database, and the judges'
floor is kept on it ([`docs/STORAGE.md`](docs/STORAGE.md)). Putting it online:
[`docs/DEPLOY.md`](docs/DEPLOY.md).

## How each part of Meko is used

| Meko part | How Unsay uses it | Code |
|---|---|---|
| Conversations | Lists every conversation and message, cleans a message in place by saving again with its `seed`, deletes a conversation where search was off | [`finder.ts`](packages/core/src/finder.ts), [`remover.ts`](packages/core/src/remover.ts) |
| Memory | Lists every memory, deletes the matching ones, copies the rest word for word in a move (restoring exact text with `memory_update`) | [`finder.ts`](packages/core/src/finder.ts), [`move.ts`](packages/core/src/move.ts) |
| Knowledge (promoted memories, files) | Finds promoted copies with `knowledgebase_search` (which `context_search` misses, finding 8) and removes them over REST | [`checker.ts`](packages/core/src/checker.ts), [`remover.ts`](packages/core/src/remover.ts) |
| Search (`context_search`) | The Checker asks three questions from fresh sessions; an empty answer counts only when a control fact in the same store was found | [`checker.ts`](packages/core/src/checker.ts) |
| Datapacks and sharing | Reads each datapack's search setting to choose the route; a move creates the new datapack, proves search is off, then deletes the old one after a typed name | [`route.ts`](packages/core/src/route.ts), [`move.ts`](packages/core/src/move.ts), [`move-delete.ts`](packages/core/src/move-delete.ts) |
| Learnings, artifacts, traces | Built against the fake server, behind `UNSAY_LOG=on`: each job writes its decisions as turns in Unsay's own datapack, `unsay-log`, saves a timing lesson as a memory, and stores its signed receipt with `artifact_put`. Before a job, one `context_search` on the log sets the Remover's wait; the Why page reads the decisions back from Meko. Live, it starts the moment `unsay-log` exists: Meko answered `INTERNAL_ERROR` to all 3 tries on 22 and 23 Dec (finding 19) | [`log.ts`](packages/core/src/log.ts), [`why/page.tsx`](apps/web/app/why/page.tsx) |
| AMP Postgres | Planned as the app's database, but AMP answers 404 to our key (finding 20). The site already stores everything in Postgres when `DATABASE_URL` is set, so AMP needs only a different address and the steps in `docs/STORAGE.md` | [`store/postgres.ts`](apps/web/lib/store/postgres.ts) |

## Results

Every run, with its command, date and commit: [`evidence/TEST_REPORT.md`](evidence/TEST_REPORT.md).

| Test | Result |
|---|---|
| Live demo on Meko, 18 Dec | 3 of 3 runs Gone, every control answered, every receipt verifies |
| Delete with search off (B8 and repeat) | Stored copy gone in 4 of 4 samples: under 1 minute, by 15 minutes twice, between 30 and 60 minutes once |
| Exact-text move | 7 of 7 copies matched the original text exactly |
| 50 live quick-route jobs, 22 to 23 Dec, first try | 48 of 50 Gone, 1 hidden not erased, 1 can't tell; 0 memories lost and 0 wrong Gone; 400 memory searches, 50 knowledge searches and 151 turns |
| The same 50 jobs after follow-ups, 23 Dec | 49 of 50 Gone after 1 follow-up (job 38); job 41 stays Can't tell because its conversation-store control didn't come back, and it can't be re-checked because Unsay never keeps the words (TEST_REPORT, run 16). |
| Learning from each job (fake server, 20 jobs) | First 10 jobs: 39.9 s in the Remover and 2 memory listings on average; next 10, with the wait set from unsay-log: 27 s and 2 listings; 20 of 20 Gone. The fake server's extraction time is fixed, so this shows the mechanism, not Meko's timings |
| Tests on the fake server | 159 Node tests passed, including the Postgres store on a Neon test branch, and 16 of 16 browser tests in each of Chrome, Firefox and WebKit; 0 failed |
| 25 visitors at once, with room for 3 runs | 3 started, 22 refused, and the judges' floor held, on files and on Postgres; a restarted server still refused |
| The comparison, live, 24 Dec: 20 new facts, one route after another | Memories deleted: 20 of 20 still retrievable. Conversations also deleted: 20 of 20 straight after, 20 of 20 after 1 hour. After Unsay's move: 0 of 20, with 20 of 20 Gone and 0 wrong Gone |

A day later it still held: on the first run's 20 facts, 24.5 hours after the conversations were deleted, 20 of 20 were still retrievable ([`comparison-24h.json`](evidence/comparison/comparison-24h.json), run 22).

How the comparison ran is in `docs/COMPARISON_PLAN.md`. A first try stopped partway and is kept
apart (TEST_REPORT, run 19).

## How to verify

- **A receipt, offline:** `node scripts/verify.mjs evidence/demo/live-run-1-receipt.json` checks the
  signature, the hash links and that the result follows from the recorded checks. One file, no
  packages, no network. The public key is in [`keys/unsay-public.json`](keys/unsay-public.json).
- **The numbers in this README:** `npm run evidence` recalculates them from the raw files in
  `evidence/` and fails if one differs.

## Proof of deployment

- Site: https://unsay-w2no.onrender.com (Render, free plan, Frankfurt), deployed on 25 Dec 2026 from commit `8cfb864`.
- Demo datapacks on Meko Cloud: `7840ba73-267b-4dfc-9ce9-ffe66c725e4f` (the deleted conversation)
  and `779c2024-342e-49b4-aaae-6704b3390262` (the fact Unsay takes back).
- Receipt signing key: `affeae69d896a2a9`.
- Sample receipt: job `rT6_BFAmYQI6oL9B`, result Gone, [`evidence/demo/live-run-1-receipt.json`](evidence/demo/live-run-1-receipt.json).
- First live run on the hosted site, 25 Dec 2026: job `Vn4h25LlBMlc39as`, result Gone, receipt
  [`evidence/demo/hosted-run-1-receipt.json`](evidence/demo/hosted-run-1-receipt.json) (TEST_REPORT, run 25).
- Every live call, by date, datapack, conversation and item: [`evidence/TRANSACTIONS.md`](evidence/TRANSACTIONS.md).

## Messages saved with a known seed

Unsay's own helper always saves a message with a known `seed`. Saving again with the same seed
overwrites that message, which is how the quick route cleans it in place.

## Related work

Other ContextCon entries mark facts as outdated, or remove secrets before they are saved. Deletion
tools with signed receipts already exist for other databases. Our claim is narrower: finding every
searchable copy inside Meko, removing it by a route we have shown works, and never taking "deleted"
or an empty search as proof. *To be checked again before submitting.*

## Limits

From every receipt: "This shows that agents using this datapack could not retrieve these words at the
times listed. After a move, it shows that access to the old datapack ended. Meko says it erases the
data in the background, which we cannot see. It does not cover Meko's backups, internal change
history or traces, the search log (kept 30 days), an agent session that is still open, files on
someone's computer, or anyone who already saw it."

What we found cannot be removed:
- **The default datapack** (`meko_default_datapack`): Meko does not allow deleting it, so a message
  that reached its search index cannot be moved out. Unsay marks it "Can't be fully fixed".
- **A teammate's memories:** only they can delete or move them ("Waiting on someone else").
- **With search on, a deleted conversation stays in search** (B5, B6). Only a move ends it.
- **A conversation with no known seed** cannot be cleaned in place. With search off it is deleted,
  and reads "Hidden, not erased" until Meko's stored copy is gone.

## Status

Work in progress for ContextCon: Remember Everything. Hosted since 25 Dec 2026 at
https://unsay-w2no.onrender.com, with the live demo on since 25 Dec. It counts against the portal
reading stored on 22 Dec; after the 1 January reset, a fresh portal reading is taken and stored with
set-allowance.

Hosting: [`render.yaml`](render.yaml), on Render's free plan. A push does not deploy; each deploy
is started from Render. Re-checks run on a GitHub Actions schedule
([`.github/workflows/recheck.yml`](.github/workflows/recheck.yml)), which stays off until the repo
is public. **The first visit after a quiet spell takes about a minute, because the host is free and
goes to sleep.** Storage is files locally and Postgres
when `DATABASE_URL` is set ([`docs/STORAGE.md`](docs/STORAGE.md)).

## License

MIT. Copyright (c) 2026 Emediong Etuk Gregory. See [`LICENSE`](LICENSE).
