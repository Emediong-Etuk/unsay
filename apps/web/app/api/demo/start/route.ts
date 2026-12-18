import { startRun, step1 } from "@/lib/demo.ts";
import { allow, ipOf, tooMany } from "@/lib/limit.ts";
import { forbidden, sameOrigin } from "@/lib/origin.ts";
import { visitorId } from "@/lib/visitor.ts";

export async function POST(req: Request) {
  if (!sameOrigin(req)) return forbidden();
  if (!allow(`demo-ip:${ipOf(req)}`, Number(process.env.UNSAY_DEMO_RUNS_PER_HOUR ?? 5), 60 * 60_000)) return tooMany();
  // For now the live demo runs only for visitors on this computer.
  const host = (req.headers.get("host") ?? "").split(":")[0];
  if (process.env.UNSAY_DEMO_LOCAL_ONLY !== "0" && !["localhost", "127.0.0.1", "[::1]"].includes(host ?? "")) {
    return Response.json({ error: "The live demo is only available on localhost for now." }, { status: 403 });
  }
  const v = (await visitorId(true))!;
  try {
    const run = await startRun(v);
    await step1(run);
    return Response.json(run);
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "The demo is not available right now." }, { status: 503 });
  }
}
