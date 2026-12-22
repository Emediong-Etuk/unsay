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
