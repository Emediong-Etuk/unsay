import { getRun, step2, step3, step4 } from "@/lib/demo.ts";
import { forbidden, sameOrigin } from "@/lib/origin.ts";
import { OUR_SIDE, shown } from "@/lib/public-error.ts";
import { visitorId } from "@/lib/visitor.ts";

type P = { params: Promise<{ id: string; step: string }> };

async function runFor(p: P) {
  const { id, step } = await p.params;
  const v = await visitorId();
  return { run: v ? getRun(id, v) : null, step };
}

export async function GET(_req: Request, p: P) {
  const { run } = await runFor(p);
  if (!run) return Response.json({ error: "No such demo run." }, { status: 404 });
  return Response.json(run, { headers: { "cache-control": "no-store" } });
}

export async function POST(req: Request, p: P) {
  if (!sameOrigin(req)) return forbidden();
  const { run, step } = await runFor(p);
  if (!run) return Response.json({ error: "No such demo run." }, { status: 404 });
  try {
    if (step === "ask" && !run.step2) await step2(run);
    else if (step === "unsay" && run.step2 && !run.step3) await step3(run);
    else if (step === "ask-again" && run.step3?.state === "done" && !run.step4) await step4(run);
    else return Response.json({ error: "That step is not available now." }, { status: 409 });
    return Response.json(run);
  } catch (e) {
    return Response.json({ error: shown(e, `${OUR_SIDE} Please try that step again.`, `demo ${step}`) }, { status: 503 });
  }
}
