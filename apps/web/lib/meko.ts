// Meko clients for a signed-in visitor. One guard and one meter per job.
import { McpTransport, MekoReader, MekoWriter, WordsGuard, UsageMeter } from "@unsay/core";
import type { Session } from "./session.ts";

export function transportFor(s: Pick<Session, "kind" | "token">): McpTransport {
  return s.kind === "oauth" ? new McpTransport({ accessToken: s.token, retries: 3, backoffMs: 1000 }) : new McpTransport({ apiKey: s.token, retries: 3, backoffMs: 1000 });
}

export function clientsFor(s: Pick<Session, "kind" | "token">, guard = new WordsGuard(), meter = new UsageMeter()) {
  const t = transportFor(s);
  return { t, guard, meter, r: new MekoReader(t, guard, meter), w: new MekoWriter(t, guard, meter) };
}

/** Owned datapacks tell us the visitor's own user id. */
export async function whoAmI(r: MekoReader): Promise<{ userId: string | null; datapacks: { id: string; name: string; grant: string; owner: string }[] } | { error: string }> {
  const res = await r.datapackList();
  if (!res.ok) return { error: res.error.code };
  const datapacks = res.value.map((d) => ({ id: d.datapack_id, name: d.datapack_name, grant: String((d as Record<string, unknown>)["grant"] ?? ""), owner: String((d as Record<string, unknown>)["user_id"] ?? "") }));
  const owned = datapacks.find((d) => d.grant === "owner");
  return { userId: owned?.owner ?? null, datapacks };
}
