import { z } from "zod";
import { startScan } from "@/lib/jobs.ts";
import { allow, ipOf, tooMany } from "@/lib/limit.ts";
import { forbidden, sameOrigin } from "@/lib/origin.ts";
import { OUR_SIDE, shown } from "@/lib/public-error.ts";
import { getSession } from "@/lib/session.ts";

const Body = z.object({
  datapackId: z.string().min(1).max(100),
  label: z.string().trim().min(3).max(120),
  words: z.string().min(1).max(500),
});

export async function POST(req: Request) {
  if (!sameOrigin(req)) return forbidden();
  const s = await getSession();
  if (!s) return Response.json({ error: "Please connect to Meko first." }, { status: 401 });
  if (!allow(`scan:${s.id}`, 10, 60 * 60_000) || !allow(`scan-ip:${ipOf(req)}`, 30, 60 * 60_000)) return tooMany();
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Please fill in both fields." }, { status: 400 });
  try {
    return Response.json(await startScan(s, parsed.data.datapackId, parsed.data.label, parsed.data.words));
  } catch (e) {
    // Never echo the request: it holds the words. The server log gets the detail with the words replaced.
    return Response.json({ error: shown(e, `${OUR_SIDE} The scan did not finish. Please try again.`, "scan", [parsed.data.words]) }, { status: 400 });
  }
}
