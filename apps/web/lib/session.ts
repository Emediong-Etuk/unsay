// The Meko credential lives only in an encrypted, httpOnly, SameSite=Strict cookie for
// 30 minutes (BUILD_PROMPT 7). Never in a database, log or error.
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { cookieSecure } from "./cookie-secure.ts";
import { localSecret } from "./keys.ts";

export const SESSION_COOKIE = "unsay_session";
export const SESSION_MINUTES = 30;

export type Session = {
  id: string;
  kind: "oauth" | "key";
  token: string;
  refreshToken?: string;
  tokenExpiresAt?: number;
  createdAt: number;
};

const key = () => localSecret("session-secret", "UNSAY_SESSION_SECRET");

export function seal(v: unknown): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const body = Buffer.concat([c.update(JSON.stringify(v), "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString("base64url");
}

export function unseal<T>(s: string | undefined): T | null {
  if (!s) return null;
  try {
    const b = Buffer.from(s, "base64url");
    const d = createDecipheriv("aes-256-gcm", key(), b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8")) as T;
  } catch {
    return null;
  }
}


export async function getSession(): Promise<Session | null> {
  const s = unseal<Session>((await cookies()).get(SESSION_COOKIE)?.value);
  if (!s || Date.now() - s.createdAt > SESSION_MINUTES * 60_000) return null;
  return s;
}

export async function setSession(s: Omit<Session, "id" | "createdAt">): Promise<Session> {
  const full: Session = { ...s, id: randomBytes(16).toString("hex"), createdAt: Date.now() };
  (await cookies()).set(SESSION_COOKIE, seal(full), { httpOnly: true, sameSite: "strict", secure: await cookieSecure(), path: "/", maxAge: SESSION_MINUTES * 60 });
  return full;
}

export async function clearSession(): Promise<void> {
  (await cookies()).delete(SESSION_COOKIE);
}
