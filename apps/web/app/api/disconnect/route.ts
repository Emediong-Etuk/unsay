import { revoke } from "@/lib/oauth.ts";
import { forbidden, sameOrigin } from "@/lib/origin.ts";
import { clearSession, getSession } from "@/lib/session.ts";

export async function POST(req: Request) {
  if (!sameOrigin(req)) return forbidden();
  const s = await getSession();
  if (s?.kind === "oauth") await revoke(s.token);
  await clearSession();
  return Response.json({ ok: true });
}
