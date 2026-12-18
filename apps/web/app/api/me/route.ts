import { clientsFor, whoAmI } from "@/lib/meko.ts";
import { getSession } from "@/lib/session.ts";

export async function GET() {
  const s = await getSession();
  if (!s) return Response.json({ connected: false });
  const { r, t } = await clientsFor(s);
  try {
    const me = await whoAmI(r);
    if ("error" in me) return Response.json({ connected: true, kind: s.kind, error: me.error });
    return Response.json({ connected: true, kind: s.kind, datapacks: me.datapacks.map((d) => ({ id: d.id, name: d.name, role: d.grant })) });
  } finally {
    await t.close().catch(() => undefined);
  }
}
