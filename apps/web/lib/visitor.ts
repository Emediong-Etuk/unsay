// A random visitor id in its own cookie, so nobody sees another visitor's demo run.
import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { cookieSecure } from "./cookie-secure.ts";

export async function visitorId(create = false): Promise<string | null> {
  const jar = await cookies();
  const v = jar.get("unsay_visitor")?.value;
  if (v && /^[A-Za-z0-9_-]{22}$/.test(v)) return v;
  if (!create) return null;
  const id = randomBytes(16).toString("base64url");
  jar.set("unsay_visitor", id, { httpOnly: true, sameSite: "strict", secure: await cookieSecure(), path: "/", maxAge: 24 * 3600 });
  return id;
}
