# Storage

Everything the site keeps between requests goes through one interface, `AppStore`
(`apps/web/lib/store/types.ts`):

| What | Files backing (`.data/`) | Postgres backing |
|---|---|---|
| Job state: steps, approved list, its hash | `jobs/<id>.json` | `unsay_jobs.state` |
| Job page: counts, masked previews, events | `job-pages/<id>.json` | `unsay_jobs.page`, `session_hash` |
| Signed receipts | `receipts/<id>.json` | `unsay_receipts` |
| Demo tally of Meko calls | `demo-usage.json` | `unsay_demo_tally`, plus totals in `unsay_demo_budget` |
| Demo reservations | `demo-reservations.json` | `unsay_demo_reservations`, plus totals in `unsay_demo_budget` |
| Demo fact pool, recorded run | `demo-pool.json`, `demo-recorded.json` | `unsay_values` |

None of these ever holds the exact words. Job state holds keys and hashes, pages hold
masked previews, and receipts hold counts and hashed ids. The leak test checks this: it
scans every file under `.data/` and, when `UNSAY_E2E_DATABASE_URL` is set, every table in
the database.

## Choosing the backing

- **Files** are the default. They are for local runs and tests, with one server process.
- **Postgres** is used when `DATABASE_URL` is set, either in the environment or as a line
  in `.env` in the repo folder. Only that one line of `.env` is read for this.
  `UNSAY_STORE=files` forces files.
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
- The same tests run against Postgres **only when `DATABASE_URL_TEST` is set**. Each run
  creates its own schema and drops it afterwards.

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
