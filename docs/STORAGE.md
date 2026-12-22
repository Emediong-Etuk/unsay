# Storage

Everything the site keeps between requests goes through one interface, `AppStore`
(`apps/web/lib/store/types.ts`):

| What | Files backing (`.data/`) | Postgres backing |
|---|---|---|
| Job state: steps, approved list, its hash | `jobs/<id>.json` | `unsay_jobs.state` |
| Job page: counts, masked previews, events | `job-pages/<id>.json` | `unsay_jobs.page`, `session_hash` |
| Signed receipts | `receipts/<id>.json` | `unsay_receipts` |
| The one tally of the hackathon account's Meko calls | `demo-usage.json` | `unsay_demo_tally`, plus totals in `unsay_demo_budget` |
| The Meko sign-in registration (client id and secret), one per site address | `oauth-client.json` | `unsay_values`, key `oauth-client` |
| Every addition to it, with its time and source | `usage-log.jsonl` | `unsay_usage_log` |
| The portal reading (allowance left, and when it was read) | `allowance.json`, `allowance-readings.jsonl` | `unsay_demo_budget.allow_*`, `unsay_allowance_readings` |
| Demo reservations | `demo-reservations.json` | `unsay_demo_reservations`, plus totals in `unsay_demo_budget` |
| Demo fact pool, recorded run | `demo-pool.json`, `demo-recorded.json` | `unsay_values` |

None of these ever holds the exact words. Job state holds keys and hashes, pages hold
masked previews, and receipts hold counts and hashed ids. The leak test checks this: it
scans every file under `.data/` and, when `UNSAY_E2E_DATABASE_URL` is set, every table in
the database.

## Choosing the backing

- **Files** are the default. They are for local runs and tests, with one server process.
- **Postgres** is used when `DATABASE_URL` is set: in the environment, as a line in `.env` in
  the repo folder, or in the file that `UNSAY_ENV_FILE` names (for example `.env.live`). Only that
  one line of the file is read. `UNSAY_STORE=files` forces files.
- **Fake mode never uses `UNSAY_ENV_FILE`**, so test data cannot reach the live database. A unit
  test checks this.

## Our databases

Both are on Neon's free plan. Their addresses are in git-ignored files and are never printed.

| Branch | File and key | Used by |
|---|---|---|
| `test` | `.env`, `DATABASE_URL_TEST` | the Postgres store tests (`npm test`), and test servers |
| `production` | `.env.live`, `DATABASE_URL` | the site with live Meko: `npm run live` locally, or `DATABASE_URL` on the host |

On 22 Dec the live demo's state was copied into `production` with `npm run migrate-data -- --env
.env.live --go`. That copied the tally of Meko calls since 18 Dec (234 calls over 11 tools), the
fact pool (7 facts), the recorded run, and the 6 receipts on the live demo's datapacks, under the
same ids. Each value was read back and compared, and each receipt's signature was checked again. It
left 61 fake-mode test receipts, 12 test jobs and 21 test job pages, all on fake datapacks. `.data/`
was not changed.

## Running the site with live Meko: `npm run live`

```
npm run live                  live Meko, production database, live demo off
npm run live -- --demo-on     the same, with the live demo on (localhost visitors only)
npm run live -- --port 3005   another port; --rebuild always builds first
```

It works the same in CMD, PowerShell and bash; it sets `UNSAY_ENV_FILE=.env.live` itself, and
never fake mode. Tested in CMD on 22 Dec with the demo off: the recorded run and its receipt came
from the production database, and a demo start was refused (503).

**Run the live demo only through `npm run live`.** Started any other way, the site would count
against the old tally in `.data/`, and the two would drift apart.

## One count for the hackathon account

The judges' floor (30 searches, 10 turns) is kept on one tally in the production database, and
everything that uses the hackathon account (`MEKO_API_KEY`) adds to it, with its source:

| Source | What | How it gets there |
|---|---|---|
| `demo` | the site's live demo, and its fact-pool top-ups | the site's store |
| `site-job` | the site's own-datapack jobs, when the signed-in account owns the live demo's datapack (that is how the site knows it is the hackathon account) | the site's store, a step at a time |
| `recheck` | the scheduled re-checks | `scripts/recheck.ts`, with `DATABASE_URL` from the GitHub secret |
| `script` | every script built on `scripts/lib/meko.ts` with `MEKO_API_KEY` (phase 0B, `create-log`, and the live jobs and moves runners when they use this account) | `apps/web/lib/store/count.ts`, per call. **A script with that key and no `.env.live` stops before its first call**, so nothing goes uncounted |
| `cli` | `npm run unsay` with the key from `.env`, when `.env.live` is here too (a tester's own account has no `.env.live`, so it is never counted) | `count.ts`, when the run ends |

The moves are planned on the second account (`MEKO_VIEWER_API_KEY`): it has its own allowance and
is not counted here.

### The portal reading: `npm run set-allowance`

```
npm run set-allowance -- --searches N --kb N --turns N [--read-at 2026-12-23T09:15:00Z]
```

- `--searches`, `--kb` and `--turns` are the memory searches, knowledge searches and turns the
  Meko portal says are left. `--read-at` is when you read it; the default is now.
- It stores the reading in the production database, then rebuilds the tally from the usage log for
  calls made at or after `--read-at`. Calls made between reading the portal and running this still
  count, and calls before it are not counted twice (they are in the portal's number).
- The reservation uses the stored reading. `UNSAY_ACCOUNT_*_LEFT` are only a fallback for when no
  reading is stored. With neither, nothing is reserved, so the live demo cannot start.
- It prints counts only: the reading, what was used since, what is left, and the room above the
  floor.
- Log times are the caller's clock, as `--read-at` is, so both come from synced machine clocks and
  not one from the database server's.

Tests (`apps/web/test/store.test.ts`, on files and on Postgres):
- only calls after the reading count;
- the reading survives a restart;
- the stored reading wins over a larger fallback;
- with neither, nothing is reserved;
- a new reading replaces the last one;
- 20 calls arriving while `set-allowance` runs are each counted exactly once.

`apps/cli/test/cli.test.ts` checks that a command-line run's calls are counted once.

**TLS:** the addresses use `sslmode=require`. pg 8 treats that as `verify-full` (the certificate is
checked), but pg 9 will give it libpq's weaker meaning. Changing it to `sslmode=verify-full` keeps
today's behaviour and silences pg's warning. That is your edit to make, since the files are yours.
- Tables are created on first start. A Postgres advisory lock makes servers that start
  together take turns.

## The demo reservation

Before a demo run makes its first Meko call, it reserves its full cost (`RUN_COST`) in
one SQL statement (`RESERVE_SQL` in `apps/web/lib/store/postgres.ts`):

> Reserve only if the allowance, minus what the tally has used, minus everything already
> reserved, minus this run's cost, stays at or above the floor (30 searches, 10 turns).

The statement is an `UPDATE` of the single budget row, with that rule as its `WHERE`
clause, chained to the `INSERT` of the reservation. Postgres runs concurrent updates of one
row one at a time, and re-checks the `WHERE` clause against the row as the previous update
left it. So two servers cannot both take the last room. The reservation is ended when step
4 finishes or the run fails. A reservation that is left behind expires after 30 minutes.

After a restart, the tally and any open reservations are still there. A job that had not
finished is shown as stopped: the words lived only in the old process's memory, so it
needs a new scan. Its steps so far stay recorded.

## Tests

- `apps/web/test/store.test.ts` always runs against files. It checks:
  - that data survives a restart;
  - 25 reservations at once, split over two store instances (exactly 3 fit above the floor);
  - that nothing stored holds the words.
- The same tests run against Postgres **only when `DATABASE_URL_TEST` is set**, in the
  environment or in `.env`. Each run creates its own schema and drops it afterwards. CI has no
  `.env`, so they are skipped there.

## What an AMP connection would need, beyond a different `DATABASE_URL`

Meko's AMP is managed Postgres. These notes are from Meko's REST spec (`openapi.json`, the
paths under `/datapacks/{id}/amp/...`). Today those paths answer 404 to our API key
(finding 20 in `docs/MEKO_FINDINGS.md`), so none of this has been tried.

1. **A cluster with a writer.** The cluster create call takes these fields:
   - `engine`: `postgres`;
   - `with_writer: true`;
   - `password`: the `cloud_admin` password, which is required when `with_writer` is set;
   - `pg_version`, `cpu` and `memory`.

   The site writes, so a read-only compute endpoint is not enough. A compute endpoint with
   `role` read_write also needs a `password`.
2. **Reachability from the host.** `connectivity` must be `ingress_external`, and then
   `allowed_cidrs` is required. A free host like Render has no fixed outbound address, so
   this would have to be `0.0.0.0/0`, protected only by the password and TLS (see
   `docs/HOSTING.md`).
3. **TLS.** Add `sslmode=require` (or `verify-full` with Meko's CA) to the connection
   string. Nothing in the spec says which CA Meko uses.
4. **Datapack scoping.** Every AMP path hangs off one datapack id. The database would
   belong to a datapack, so deleting that datapack would probably take the database with
   it. It must not be a datapack that Unsay itself moves or deletes.
5. **vCPU budget.** `GET /datapacks/{id}/amp/core-budget` returns the account's AMP vCPU
   budget. A cluster has to fit inside it.
6. **One-time cost.** Creating a cluster and a datapack for it would come out of the
   account's allowance, which never resets. This needs your OK first.
