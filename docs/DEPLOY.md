# Deploy: Render (free) and the GitHub re-checks

Step by step, for the owner.

**Deployed on 25 Dec 2026.** Who did what:
- you made the Render account;
- Claude, in a chat, created and approved the Blueprint (`exs-dcn6olss728c73dd4i10`, auto-sync
  off) through Render's connector, with `UNSAY_ORIGIN` set to the `-w2no` address at approval;
- you set the two secrets (`DATABASE_URL`, `UNSAY_SESSION_SECRET`) and the Secret File, and
  started the 13:57 UTC deploy;
- Claude, in that chat, ran the page checks through Render's connector.

 The service is `srv-dcn6os4ipgvc73bhdt7g`, at
**https://unsay-w2no.onrender.com**. Render added `-w2no` to the service name, so the address is not
`unsay.onrender.com`. The deploy was from commit `8cfb864`. Part 1 is kept as
the record of how it was made; the checks done afterwards are in 1.5 and in TEST_REPORT run 21.

Two rules hold all the way through:

- **No value is ever written here, or typed where others can see it.** Each value has a source: a
  file in the repo folder and a key name. `npm run copy-secret` puts it on the clipboard without
  showing it.

  **Before the first copy, turn off Windows clipboard history:** open Settings, then System, then
  Clipboard, and switch **Clipboard history** off. With it on, Windows keeps every copied value in
  a list (Windows key + V) after the clipboard itself is cleared. If it was on, click **Clear**
  on that page when you have finished.

  ```
  npm run copy-secret -- .env.live DATABASE_URL     one key's value from an env file
  npm run copy-secret -- .keys/unsay-signing.pem    a whole file, line breaks kept
  ```

  It prints only how many characters it copied. Paste with Ctrl+V, then go back to the window
  where it runs and press Enter: it clears the clipboard and prints "Clipboard cleared." If you
  don't press Enter, it clears the clipboard after 60 seconds anyway. It works in CMD, PowerShell
  and bash.
- **Nothing that spends the account's allowance goes on here.** The live demo stays off, and the
  re-checks stay off. The order for switching things on is at the end, and every step in it
  waits for your OK.

**The repo is private**, and stays private until shortly before submission. Two things follow:

- **Render needs access through its GitHub app.** Render cannot see a private repo on its own:
  when you connect GitHub (1.1), install Render's GitHub app and give it access to
  `Emediong-Etuk/unsay` (choosing only that repo is enough). Without it, the repo does not appear in
  the list at step 3.
- **The re-checks stay off until the repo is public.** On a private repo, GitHub Actions minutes are
  a limited free allowance; scheduled re-checks would use them up. So `UNSAY_RECHECKS` stays unset
  (Part 2.2) while the repo is private, even after the live demo goes on. Before making the repo
  public, run `npm run prepublish-check`: it scans every commit for secrets.

The Render steps follow Render's docs as read on 22 Dec 2026 ("Infrastructure as code", "Blueprint
spec", "Environment variables", "Node version", "Free instances"). Where those pages did not say
what a screen looks like, these steps say so.

## Part 1. Render, from `render.yaml`

### 1.1 Make the Blueprint

1. Sign in to the Render Dashboard with GitHub, so Render can see the repo
   `Emediong-Etuk/unsay`. The repo is private: when GitHub asks, install Render's GitHub app and
   give it access to this repo. If it is missing at step 3, open the app's settings on GitHub
   (**Settings**, **Applications**, Render, **Configure**) and add the repo there.
2. Click **New**, then **Blueprint**.
3. Click **Connect** next to `Emediong-Etuk/unsay`.
4. Name the Blueprint `unsay` and choose branch `master`. Leave **Blueprint Path** empty:
   `render.yaml` is at the repo root.
5. Render lists what it will make: one web service, `unsay`, on the **Free** plan, in Frankfurt.
   If it shows errors in the file instead, stop and send me the error text.
6. Render asks for the values of the settings marked `sync: false`. Its docs say this happens
   "only when it first creates a service", and that later changes are made on the service's
   **Environment** page. Fill them in from the table in 1.2.
7. Click **Deploy Blueprint**.

### 1.2 The settings

**Already in `render.yaml`:** you type nothing for these.

| Key | Value | Why |
|---|---|---|
| `NODE_VERSION` | `24` | the Node that CI tests with (Render's docs: this setting comes first) |
| `UNSAY_FREE_HOST` | `1` | shows the line that the first visit after a quiet spell takes about a minute |
| `UNSAY_SIGNING_KEY_FILE` | `/etc/secrets/unsay-signing.pem` | where Render puts the Secret File from 1.3 |
| `UNSAY_DEMO_LIVE` | `0` | the live demo is off |

**Asked for at step 6** (`sync: false`):

| Key | Where the value comes from | Notes |
|---|---|---|
| `DATABASE_URL` | `.env.live`, key `DATABASE_URL`: `npm run copy-secret -- .env.live DATABASE_URL` | the Neon `production` branch |
| `UNSAY_SESSION_SECRET` | the file `.keys/session-secret`: `npm run copy-secret -- .keys/session-secret` | keeps visitors signed in across restarts. Without it, each restart makes a new secret and signs everyone out |
| `UNSAY_ORIGIN` | the site's own address: `https://unsay-w2no.onrender.com` (Render added `-w2no` to the name, see 1.4) | used for Meko sign-in |
| `MEKO_API_KEY` | **leave empty for now.** Later: `.env`, key `MEKO_API_KEY` | only the live demo uses it, and it is off |

Settings this deploy must **not** have: `UNSAY_FAKE_MEKO`, `UNSAY_ENV_FILE`, `UNSAY_STORE`,
`UNSAY_DATA_DIR`, and the `UNSAY_ACCOUNT_*_LEFT` fallbacks. Without those fallbacks, the demo can
only use a reading stored with `npm run set-allowance`.

### 1.3 The signing key, as a Secret File

The key spans several lines. Render's docs show multi-line values only for a bulk `.env` import,
and do not say whether a single value box keeps line breaks. So the key goes in as a **Secret
File**, which Render describes as being for files such as a private key. Render puts it at
`/etc/secrets/<file name>`.

1. Open the `unsay` service, then **Environment**.
2. Under **Secret Files**, click **Edit** if it is there, then **Add file**.
3. File name: `unsay-signing.pem`. That is the name `UNSAY_SIGNING_KEY_FILE` points to.
4. Run `npm run copy-secret -- .keys/unsay-signing.pem`, click in the contents box, press Ctrl+V,
   then click **Done**.
5. Save. If Render offers a choice, pick the option that also redeploys.

This is the same key, id `affeae69d896a2a9`, that signed every receipt so far. So old and new
receipts verify against the one public key in `keys/unsay-public.json`.

### 1.4 First deploy and the address

1. **A push does not deploy.** `render.yaml` sets `autoDeployTrigger: "off"`, so a new commit
   goes live only when you start a deploy from the `unsay` service's page in Render. The
   Blueprint's auto-sync is off too, so a change to `render.yaml` itself is not applied until you
   sync the Blueprint from its page. The Blueprint's first creation deployed once by itself.
2. The build runs `npm ci` and builds the site, and takes a few minutes. Render's docs I read do not
   say where the service's address and logs appear on screen. They are on the `unsay` service's
   own page.
3. The address is **https://unsay-w2no.onrender.com**: Render added `-w2no` to the service name. `UNSAY_ORIGIN` on the
   **Environment** page must be exactly that address, or Meko sign-in will not come back to the
   site. It was set to that address when the Blueprint was approved, and Meko sign-in on `/connect`
   worked on the afternoon of 25 Dec 2026.

### 1.5 Check it worked, with the live demo off

Open these in a browser. Nothing here makes a Meko call.

1. `https://unsay-w2no.onrender.com/`. The first load after a quiet spell can take about a minute: that is
   the free host waking up. The home page should load, with the line at the bottom: "This site runs
   on a free host. After a quiet spell it goes to sleep, so the first visit takes about a minute to
   load."
2. `https://unsay-w2no.onrender.com/api/demo/status`. It should contain `"live":false` and `"reason":"The
   live demo is switched off."`, with a `"recorded"` run. That run comes from the production
   database, so this also shows `DATABASE_URL` works.
3. `https://unsay-w2no.onrender.com/receipt/dQCdxjqH9jvBL3uAXZetoUBW`. It should show the recorded run's
   receipt, result **Gone**, key `affeae69d896a2a9`. It too comes from the database.
4. On the home page, click **Try it yourself**. It should show the recorded run, not start a live
   one.
5. `https://unsay-w2no.onrender.com/verify`. Paste the JSON from step 3's link `/api/receipt/dQCdxjqH9jvBL3uAXZetoUBW`:
   the signature should verify.
6. To check a new receipt can be signed with the Secret File, sign in with your own Meko key on
   `/connect` and run a scan. A scan only reads, but it spends a few searches from that account.
   So **only with your OK**. On the hackathon account it counts against the stored reading (see
   "Order for going live"). Until then, steps 1 to 5 are enough.

**Checked on 25 Dec 2026, about 14:03 UTC**, with the live demo off (by Claude, in a chat, through Render's
connector; TEST_REPORT run 21): step 2 (`"live":false`, "The live demo is switched off.", and the recorded run, so
`DATABASE_URL` works); step 3 (result Gone, and the receipt page's **Verify** button said the
signature is valid); step 1 (the home page shows the recorded run and the free-host line). **Meko sign-in** on `/connect` worked that afternoon (by you), which
confirms `UNSAY_ORIGIN`. **Step 6, a new receipt signed with the Secret File:** done on 25 Dec 2026
at 20:30 UTC by the first hosted live demo run, whose receipt verifies offline against key
`affeae69d896a2a9` (TEST_REPORT run 25).

Known costs of the free plan (`docs/HOSTING.md`):
- it sleeps after 15 quiet minutes;
- its disk is wiped on every restart, but everything that matters is in the database, the Meko
  sign-in registration included: a restart reuses it, and registers nothing new;
- 750 free hours a month per workspace.

## Part 2. GitHub: what `recheck.yml` needs

Open https://github.com/Emediong-Etuk/unsay, then **Settings**, **Secrets and variables**,
**Actions**.

### 2.1 Secrets (the **Secrets** tab, **New repository secret**)

| Name | Where the value comes from |
|---|---|
| `MEKO_API_KEY` | `.env`, key `MEKO_API_KEY`: `npm run copy-secret -- .env MEKO_API_KEY` |
| `DATABASE_URL` | `.env.live`, key `DATABASE_URL`: `npm run copy-secret -- .env.live DATABASE_URL` |
| `UNSAY_SIGNING_KEY_PEM` | the file `.keys/unsay-signing.pem`: `npm run copy-secret -- .keys/unsay-signing.pem`. The secret box keeps line breaks; a key whose breaks became `\n` works too |

For each one, type the name, paste the value, then click **Add secret**. GitHub never shows a secret
again after it is saved.

### 2.2 Variables (the **Variables** tab)

Add **none yet.** `UNSAY_RECHECKS` switches the re-checks on: it is set to `on` only at step 5 of
the order below, and **only once the repo is public** (private repos get limited free Actions
minutes). The dry run in 2.3 is a single manual run and is fine while the repo is private. The `UNSAY_ACCOUNT_*_LEFT` variables are a fallback that is not needed: the
workflow uses the reading stored with `npm run set-allowance`.

### 2.3 Check the secrets with a dry run (no Meko call)

1. Open the **Actions** tab, choose **recheck** on the left, then click **Run workflow**.
2. Leave **live** unticked, then click the green **Run workflow**.
3. Open the run. The step "Re-check what is due" should print `... demo receipt(s) have a re-check
   due.` That shows `DATABASE_URL` works. While `UNSAY_RECHECKS` is not `on`, the run never calls
   Meko, even if **live** is ticked.

## Order for going live: each step waits for your OK

Nothing goes live before a portal reading is stored. One is: the reading of 22 Dec 2026, 21:19 UTC
(finding 21). After run 25 the tally leaves 4,246 searches, 4,932 knowledge searches and 9,760
turns against it.

1. **Live jobs** (`docs/LIVE_JOBS_PLAN.md`, on account 1, in `unsay-phase0b-b1`). **Done:** 50
   jobs on 22 to 23 Dec, plus job 38's follow-up. Their calls are in the one tally (source `script`).
2. **Live moves** (`docs/LIVE_MOVES_PLAN.md`: 3 moves on the hackathon account, 6 datapacks, 3 old
   ones deleted as part of the moves). **Done** on 24 Dec, 3 of 3 Gone (TEST_REPORT run 19).
3. **The live demo is on at the hosted site since 25 Dec 2026**, on your OK, with the reading
   already stored (22 Dec, 21:19 UTC). **Done:** after the `4d55739` deploy, the first hosted run
   passed end to end at 20:28 to 20:30 UTC, Gone (TEST_REPORT run 25). No new reading is stored before 1 January: the 24 Dec portal reading showed 0
   used, although our tally counts 408 memory searches, 51 knowledge searches and 153 turns since
   the 22 Dec reading (finding 22), so storing it would drop searches already counted.
   - locally: `npm run live -- --demo-on`. It refuses to start unless a reading is stored, and one
     is;
   - on Render: **Environment**, set `MEKO_API_KEY` (from `.env`), `UNSAY_DEMO_LIVE` to `1` and
     `UNSAY_DEMO_LOCAL_ONLY` to `0`, then save and start a deploy;
   - **stays as it is:** `UNSAY_LOG` stays off, and `UNSAY_ALLOW_MOVES` stays unset on Render;
   - re-checks: on GitHub, **Variables**, **New repository variable**, `UNSAY_RECHECKS` = `on`.
     **Only after the repo is public** (and `npm run prepublish-check` passed before it was made
     public). While it is private, leave this unset.

   Each demo run reserves its full cost against the stored reading, and the demo stops at the
   judges' floor of 30 searches and 10 turns.
4. **On or after 1 January (UTC), after the reset, you read the Meko portal again** for the
   hackathon account (memory searches, knowledge searches and turns left, and the time you read
   them), **and run set-allowance again** with that reading, from the repo folder:

   ```
   npm run set-allowance -- --searches N --kb N --turns N --read-at <the time you read it, e.g. 2027-01-01T10:05:00Z>
   ```

   It prints what was used since that time and how far above the judges' floor that leaves.
