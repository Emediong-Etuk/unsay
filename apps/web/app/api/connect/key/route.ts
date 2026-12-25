// Fallback: paste an API key. It is checked with one read-only call, then kept only in the
// encrypted session cookie.
import { z } from "zod";
import { clientsFor, whoAmI } from "@/lib/meko.ts";
import { forbidden, sameOrigin } from "@/lib/origin.ts";
import { OUR_SIDE, shown } from "@/lib/public-error.ts";
import { setSession } from "@/lib/session.ts";

const Body = z.object({ apiKey: z.string().trim().min(4).max(400) });

export async function POST(req: Request) {
  if (!sameOrigin(req)) return forbidden();
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "That does not look like a Meko API key." }, { status: 400 });
  let c;
  try { c = await clientsFor({ kind: "key", token: parsed.data.apiKey }); } catch (e) { return Response.json({ error: shown(e, `${OUR_SIDE} Please try again.`, "connect key") }, { status: 400 }); }
  const { r, t } = c;
  try {
    const me = await whoAmI(r);
    if ("error" in me) return Response.json({ error: `Meko did not accept that key (${me.error}).` }, { status: 401 });
    await setSession({ kind: "key", token: parsed.data.apiKey });
    return Response.json({ ok: true, datapacks: me.datapacks.length });
  } catch {
    return Response.json({ error: "Could not reach Meko. Please try again." }, { status: 502 });
  } finally {
    await t.close().catch(() => undefined);
  }
}
