// Whether cookies get the Secure flag. Always, except for a plain-http localhost address: WebKit
// (Safari) drops Secure cookies on http://localhost, where Chrome and Firefox keep them. A hosted
// site is never localhost, so it always gets Secure cookies, even if UNSAY_ORIGIN is not set.
import { headers } from "next/headers";

const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;

export async function cookieSecure(): Promise<boolean> {
  const h = await headers();
  const host = (h.get("host") ?? "").toLowerCase();
  const proto = (h.get("x-forwarded-proto") ?? "").split(",")[0]!.trim();
  return !(LOCAL.test(host) && proto !== "https");
}
