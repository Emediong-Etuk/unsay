import { routeHint } from "@unsay/core";
import { clientsFor } from "@/lib/meko.ts";
import { getSession } from "@/lib/session.ts";

// Who is signed in, and each datapack with what it will need. Uses datapack_list and one
// datapack_describe per datapack: no searches. Only the fields below leave the server
// (datapack_describe also returns a database connection string, which never does).
export async function GET() {
  const s = await getSession();
  if (!s) return Response.json({ connected: false });
  const { r, t } = await clientsFor(s);
  try {
    const list = await r.datapackList();
    if (!list.ok) return Response.json({ connected: true, kind: s.kind, error: list.error.code });
    const rows = list.value.map((d) => d as Record<string, unknown> & { datapack_id: string; datapack_name: string });
    const owned = rows.filter((d) => d["grant"] === "owner");
    const email = owned.map((d) => d["datapack_owner_email_id"]).find((x): x is string => typeof x === "string") ?? null;
    const datapacks = [];
    for (const d of rows) {
      const desc = await r.datapackDescribe(d.datapack_id);
      const optOut = desc.ok ? desc.value.conversation_search_opt_out === true : null;
      const grant = String(d["grant"] ?? "");
      datapacks.push({ id: d.datapack_id, name: d.datapack_name, role: grant, hint: routeHint({ name: d.datapack_name, grant, optOut, ownedCount: owned.length }) });
    }
    return Response.json({ connected: true, kind: s.kind, email, datapacks });
  } finally {
    await t.close().catch(() => undefined);
  }
}
