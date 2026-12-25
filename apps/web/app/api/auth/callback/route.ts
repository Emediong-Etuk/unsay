import { cookies } from "next/headers";
import { exchangeCode, siteOrigin } from "@/lib/oauth.ts";
import { setSession, unseal } from "@/lib/session.ts";
import { OUR_SIDE, shown } from "@/lib/public-error.ts";

const back = (q: string) => Response.redirect(`${siteOrigin()}/connect?${q}`, 302);

export async function GET(req: Request) {
  const url = new URL(req.url);
  const jar = await cookies();
  const flow = unseal<{ verifier: string; state: string; at: number }>(jar.get("unsay_oauth")?.value);
  jar.delete({ name: "unsay_oauth", path: "/api/auth" });
  if (url.searchParams.get("error")) return back(`error=${encodeURIComponent(`Meko sign-in was not completed (${url.searchParams.get("error")}).`)}`);
  const code = url.searchParams.get("code");
  if (!flow || !code || url.searchParams.get("state") !== flow.state || Date.now() - flow.at > 600_000) {
    return back(`error=${encodeURIComponent("The sign-in expired or did not match. Please try again.")}`);
  }
  try {
    const t = await exchangeCode(code, flow.verifier);
    await setSession({ kind: "oauth", token: t.access_token, ...(t.refresh_token ? { refreshToken: t.refresh_token } : {}), ...(t.expires_in ? { tokenExpiresAt: Date.now() + t.expires_in * 1000 } : {}) });
    return back("connected=1");
  } catch (e) {
    return back(`error=${encodeURIComponent(shown(e, `${OUR_SIDE} Meko sign-in did not finish. Please try again.`, "auth callback"))}`);
  }
}
