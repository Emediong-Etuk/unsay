# Hosting options (checked 22 December 2026, nothing signed up for or paid)

Need: the web app plus a worker that runs all the time (jobs, re-checks), and a fixed outbound IP
that AMP Postgres can allowlist. Sizes assume the web app and worker on 1 GB in total, or a 1 GB
web app plus a 512 MB worker. Bandwidth is extra on all three and small for us.

| Host | Always-on cost per month | Fixed outbound IP | Total, about |
|---|---|---|---|
| **Fly.io** | No platform fee. 1 GB shared-cpu-1x Machine $6.70; a 512 MB one $3.69 | Yes. Static egress IP $3.60 per region, scoped to our app, not shared with other customers | **$10.30** (one 1 GB Machine) to **$14** (plus a 512 MB worker) |
| **Railway** | Pro plan $20, which includes $20 of usage. RAM $10 per GB, CPU $20 per vCPU, billed on use | Pro plan only. No separate price listed. Railway says the address "may be shared with other customers" and changes if the region changes | **$20**, more if usage passes $20 |
| **Render** | Pro workspace $25, plus compute: 512 MB $7, 2 GB $25 per service | Dedicated IPs (a set) on Pro and up, $100 per set. Without it, outbound traffic uses Render's shared regional ranges | **$139** (Pro $25, two 512 MB services $14, IP set $100) |

**Recommendation: Fly.io.** It is the cheapest and the only one whose fixed IP belongs to our app
alone. An allowlist on a shared IP would also let other customers' traffic through. Its static egress
IP is per region, so we run in one region.

Sources:
- Fly.io pricing: https://docs.fly.io/about/pricing
- Fly.io egress IPs: https://docs.fly.io/networking/egress-ips
- Railway plans: https://docs.railway.com/reference/pricing/plans
- Railway static outbound IPs: https://docs.railway.com/reference/static-outbound-ips
- Render pricing: https://render.com/pricing

---

## Free route (22 December 2026): the card can't pay Fly.io

Checked, nothing signed up for.

| Free option | What it gives | Fits Unsay? |
|---|---|---|
| **Render free web service** | 0.1 CPU, 512 MB. Sleeps after 15 minutes with no incoming traffic; waking takes about a minute. 750 free hours a month per workspace. No background workers or one-off jobs on free. Disk is wiped on every restart, redeploy or sleep. Render may restart it at any time. | **Yes, best free fit.** Runs our Next.js server as it is. |
| Vercel Hobby | Serverless functions, at most 300 s each. | Not without a rewrite. Our demo and jobs keep state in the server process between requests and run after the reply, which serverless does not allow. |
| Hugging Face Spaces | 2 vCPU, 16 GB on free hardware. | **No.** Docker Spaces now need the paid PRO plan; only static Spaces are free. |
| Koyeb | Sources disagree on whether a free web service still exists. | Unconfirmed, so not counted. |

**Re-checks by GitHub Actions.** Standard runners are free for public repositories. A scheduled
workflow runs the re-check script directly, with the Meko key as a repository secret, so it does not
need the site to be awake. GitHub's limits page gives 6 hours per job. The shortest schedule, delays
and auto-disabling are not on GitHub's limits page; third-party guides report every 5 minutes at the
shortest, and runs 5 to 30 minutes late or later. So the 15-minute re-check can run late. The receipt
records the real time of each check, so a late re-check is still truthful, only slower.

**AMP open to all addresses.** It is not possible today, and the reason isn't the IP: our account
cannot reach AMP at all. Meko's API spec lists `/datapacks/{id}/amp/...` (clusters, branches,
compute endpoints, `core-budget`), but on 22 Dec both `core-budget` and the cluster list answered
**404 Not Found** to our API key, and the MCP server has no `amp_*` tools (finding 20). If AMP opens
up, the compute endpoint takes `allowed_cidrs` and a `cloud_admin` password, so "all addresses
(`0.0.0.0/0`), strong password, TLS" can be asked for. Whether Meko accepts `0.0.0.0/0` is untested.

### What we lose compared with Fly.io

1. **Always on.** The first visitor after 15 quiet minutes waits about a minute. A judge may see that.
2. **A worker.** Nothing runs in the background. A job runs only while its page keeps polling.
   Re-checks move to GitHub Actions and can run late (`.github/workflows/recheck.yml`, off until
   switched on). They cover the demo's receipts only: a user's own job cannot be re-checked until
   the opt-in fingerprint of BUILD_PROMPT 6.2 is built.
3. **Storage.** The disk is wiped on every sleep and restart. *Done since:* jobs, receipts, the
   demo's tally and its reservations now go to Postgres when `DATABASE_URL` is set, and the
   reservation is one atomic SQL statement, so the 30-search floor holds across restarts and
   servers (`docs/STORAGE.md`). The database itself is still to choose: AMP is unavailable
   (above), and Render's free Postgres expires after 30 days. The owner plans Neon's free plan.
4. **A fixed outbound IP.** None, but it no longer matters if AMP allows all addresses.
5. **Speed.** 0.1 CPU instead of a shared full CPU: slower pages and slower Checker runs.
6. **Room.** 512 MB, like Fly's smallest Machine. Enough for the site, not for a build on the host.
7. **Reliability.** Render may restart a free service at any time, and a job in progress then
   continues only when someone opens it again (our crash recovery resumes it from the last step).

Sources: https://render.com/docs/free, https://vercel.com/docs/plans/hobby,
https://huggingface.co/docs/hub/spaces-overview, https://huggingface.co/docs/hub/spaces-sdks-docker,
https://docs.github.com/en/actions/administering-github-actions/usage-limits-billing-and-administration,
https://docs.github.com/en/actions/reference/limits
