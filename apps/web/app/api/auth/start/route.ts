// Starts Meko sign-in. The PKCE verifier and state ride in a short-lived encrypted cookie.
// It is SameSite=Lax because Meko's redirect back is a cross-site navigation.
import { cookies } from "next/headers";
import { authorizeUrl, ensureClient, pkce } from "@/lib/oauth.ts";
import { seal } from "@/lib/session.ts";
import { cookieSecure } from "@/lib/cookie-secure.ts";
import { OUR_SIDE, shown } from "@/lib/public-error.ts";

export async function GET() {
  try {
    const client = await ensureClient();
    const p = pkce();
    (await cookies()).set("unsay_oauth", seal({ verifier: p.verifier, state: p.state, at: Date.now() }), {
      httpOnly: true, sameSite: "lax", secure: await cookieSecure(), path: "/api/auth", maxAge: 600,
    });
    return Response.redirect(authorizeUrl(client, p.challenge, p.state), 302);
  } catch (e) {
    return Response.redirect(`${new URL("/connect", process.env.UNSAY_ORIGIN ?? "http://localhost:3000")}?error=${encodeURIComponent(shown(e, `${OUR_SIDE} Meko sign-in did not start. Please try again.`, "auth start"))}`, 302);
  }
}
