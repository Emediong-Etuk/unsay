# Unsay

**Take it back. Everywhere your agents kept it.**

## The problem

On 18 December 2026, a teammate's agent read a conversation 3 hours 49 minutes after its owner
deleted it, and the conversation wasn't in the teammate's list. We are reporting it to Meko.

The owner deleted the conversation with Meko's `conversation_delete` at 12:32:52 UTC. At
16:22:24 UTC, a second account with Viewer access asked `context_search` from a fresh session and
got the made-up gate code back. That conversation was not in the Viewer's `conversation_list`.
1 of 1, in a test datapack with made-up facts. Evidence: [`evidence/phase0b/b5_result.json`](evidence/phase0b/b5_result.json),
finding 13 in [`docs/MEKO_FINDINGS.md`](docs/MEKO_FINDINGS.md).

Earlier the same day we saved 20 made-up facts through one Meko-connected agent and deleted every
memory of them, and another agent could still read back all 20, because the original conversation
stays searchable ([`evidence/phase0/PHASE0_REPORT.md`](evidence/phase0/PHASE0_REPORT.md), T1).

## What Unsay does

You say what to take back. Unsay finds every copy in a Meko datapack and removes it by a route
that works for that datapack. Then a separate Checker agent tries to get it back, and you get a
signed receipt with an honest result: Gone only when the Checker's control facts were found and the
words were not.

## Try it

```
npm install
npm test                          # 114 tests against a fake Meko server
npm run build -w @unsay/web
UNSAY_FAKE_MEKO=1 npm run start -w @unsay/web   # http://localhost:3000, no Meko account needed
```

Verify a receipt offline: `node scripts/verify.mjs evidence/demo/live-run-1-receipt.json`.

## Results

See [`evidence/TEST_REPORT.md`](evidence/TEST_REPORT.md) for every run, with its command, date and commit.

## Messages saved with a known seed

Unsay's own helper always saves a message with a known `seed`. Saving again with the same seed
overwrites that message, which is how the quick route cleans it in place.

## Status

Work in progress for ContextCon: Remember Everything. Not yet hosted; the live demo runs on
localhost only.
