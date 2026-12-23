# Receipt format (`unsay-receipt/1`)

A receipt says what Unsay did and what its Checker could still find afterwards. It is JSON signed with Ed25519. It never contains the words that were taken back. It contains the label only if the user ticks the box.

## Check one yourself

```
node scripts/verify.mjs docs/examples/receipt-example-fake-meko.json
node scripts/verify.mjs first.json recheck-1.json recheck-2.json      # oldest first
```

One file, no packages, no network. It checks three things:

1. **Signature:** Ed25519 over the canonical JSON of every field except `signature`. The public key is in `keys/unsay-public.json` and is also served at `/.well-known/unsay-key.json`.
2. **Results follow from the checks:** for each store, it recalculates the result from the recorded listing, control and counts using the table below. It also recalculates the overall result as the worst of them.
3. **Re-check chain:** each re-check's `previous` must equal `sha256:` plus the SHA-256 of the canonical JSON of the receipt before it.

`docs/examples/receipt-example-fake-meko.json` comes from a job run against the **fake** Meko server, not live Meko. It is there so you can try the script.

## Canonical JSON

Object keys are sorted, there are no spaces, and arrays keep their order. The stored file uses the fixed field order below for readability. The signature does not depend on that order.

## Fields

| Field | Meaning |
|---|---|
| `version` | `unsay-receipt/1` |
| `kind` | `check` (the first job), `recheck` (the Checker again, nothing removed) or `follow_up` (a later removal and check of the same job). A `recheck` or `follow_up` links to the receipt before it through `previous` |
| `job_id` | The job |
| `route` | `clean_in_place`, `move` or `first_aid` |
| `started_at`, `ended_at`, `checked_at` | ISO times |
| `datapack` | `sha256:` + SHA-256 of the datapack ID checked (the new one after a move) |
| `old_datapack` | Same, for the old datapack after a move, otherwise `null` |
| `label`, `questions` | The label and the three questions, only if the user allowed it, otherwise `null` |
| `counts_before` | Copies the Finder found, per store |
| `counts_after` | Copies the Checker still found, per store |
| `actions` | Each action: `store`, `item` (store plus a hashed item ID), `tool`, `result`, `at`. A step that failed also has `error`: Meko's `code`, and its `detail` when it gave one, with the words masked and at most 300 characters. Receipts made before 24 Dec 2026 have no `error` |
| `checks` | Each store's check (below) |
| `old_datapack_refused` | After a move: whether Meko now answers `datapack_access_denied` for the old ID |
| `previous` | Hash of the receipt this one follows (a re-check or a follow-up), otherwise `null` |
| `result` | Overall result |
| `limits` | The limits text, on every receipt |
| `signature` | `{ alg: "Ed25519", key_id, value }`, with `value` in base64 |

Each entry in `checks` has: `store`, `listing` (`complete`: `true`, `false`, or `null` for files, which cannot be listed), `control` (`kind`, `found`), `questions_asked`, `found` (`by_search`, `live`, `stored_only`, `teammate_only`), `remains_at` (hashed item IDs) and `result`.

## Result table

Checked in this order:

| Condition | Result |
|---|---|
| Found by any search | Still there (`still_there`) |
| Found in a live item, all of them a teammate's | Waiting on someone else (`waiting_on_someone_else`) |
| Found in a live item | Still there |
| Listing incomplete | Can't tell (`cant_tell`) |
| Control not found | Can't tell |
| Only in a stored copy no search returns | Hidden, not erased (`hidden_not_erased`) |
| Store cannot be listed (files) | No agent search returned it (`not_returned`) |
| Otherwise | Gone (`gone`) |

Overall: the worst store result, in this order: Still there, Can't tell, Waiting on someone else, Hidden, not erased, No agent search returned it, Gone. On a re-check, if the previous result was Gone, No agent search returned it, Hidden, not erased or It came back, and the words are found again, the result is **It came back** (`came_back`).
