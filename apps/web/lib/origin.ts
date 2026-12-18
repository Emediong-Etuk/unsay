// Same-origin check for every state-changing route (BUILD_PROMPT 7).
import { siteOrigin } from "./oauth.ts";

export function sameOrigin(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return false;
  const host = req.headers.get("host");
  return origin === siteOrigin() || (!!host && (origin === `http://${host}` || origin === `https://${host}`));
}

export const forbidden = () => Response.json({ error: "This request must come from the Unsay page itself." }, { status: 403 });
