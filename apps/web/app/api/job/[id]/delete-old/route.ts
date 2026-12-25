import { z } from "zod";
import { deleteOld, getJob, view } from "@/lib/jobs.ts";
import { forbidden, sameOrigin } from "@/lib/origin.ts";
import { OUR_SIDE, shown } from "@/lib/public-error.ts";
import { getSession } from "@/lib/session.ts";

const Body = z.object({ typedName: z.string().max(200) });

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!sameOrigin(req)) return forbidden();
  const s = await getSession();
  const j = s ? await getJob((await params).id, s) : null;
  if (!j) return Response.json({ error: "No such job in this session." }, { status: 404 });
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Type the old datapack's name." }, { status: 400 });
  try {
    await deleteOld(j, parsed.data.typedName);
    return Response.json(view(j));
  } catch (e) {
    return Response.json({ error: shown(e, `${OUR_SIDE} The old datapack was not deleted.`, "job delete-old") }, { status: 400 });
  }
}
