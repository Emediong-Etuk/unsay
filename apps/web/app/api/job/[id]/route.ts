import { getJob, view } from "@/lib/jobs.ts";
import { getSession } from "@/lib/session.ts";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await getSession();
  const j = s ? await getJob((await params).id, s) : null;
  if (!j) return Response.json({ error: "No such job in this session." }, { status: 404 });
  return Response.json(view(j), { headers: { "cache-control": "no-store" } });
}
