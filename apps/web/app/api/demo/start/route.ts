import { startRun, step1 } from "@/lib/demo.ts";
import { allow, ipOf, tooMany } from "@/lib/limit.ts";
import { forbidden, sameOrigin } from "@/lib/origin.ts";
import { visitorId } from "@/lib/visitor.ts";

export async function POST(req: Request) {
  if (!sameOrigin(req)) return forbidden();
  if (!allow(`demo-ip:${ipOf(req)}`, 5, 60 * 60_000)) return tooMany();
  const v = (await visitorId(true))!;
  try {
    const run = await startRun(v);
    await step1(run);
    return Response.json(run);
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "The demo is not available right now." }, { status: 503 });
  }
}
