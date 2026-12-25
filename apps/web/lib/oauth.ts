// Meko sign-in: OAuth authorization code with PKCE (S256) and dynamic client registration
// (B7). The client is registered once per site address and kept in the store.
import { createHash, randomBytes } from "node:crypto";
import { readJson } from "./keys.ts";
import { PublicError } from "./public-error.ts";
import { store } from "./store/index.ts";
import type { AppStore } from "./store/types.ts";

const CLIENT_KEY = "oauth-client";

export const ISSUER = "https://mcp.mekodata.ai";
export const AUTHORIZE = `${ISSUER}/authorize`;
export const TOKEN = `${ISSUER}/token`;
export const REGISTER = `${ISSUER}/register`;
export const REVOKE = `${ISSUER}/revoke`;
export const RESOURCE = `${ISSUER}/mcp`;
export const SCOPE = "openid email profile";
const UA = { "User-Agent": "unsay/0.1" };

type Client = { client_id: string; client_secret: string; redirect_uri: string };

export const siteOrigin = () => process.env.UNSAY_ORIGIN ?? "http://localhost:3000";
export const redirectUri = () => `${siteOrigin()}/api/auth/callback`;

type Deps = { store: () => Promise<Pick<AppStore, "getValue" | "putValue">>; fetch: typeof fetch; legacy: () => Client | null };
const defaults: Deps = { store, fetch: (...a) => fetch(...a), legacy: () => readJson<Client>("oauth-client.json") };
let pending: Promise<Client> | null = null;

/**
 * The sign-in client, registered once per site address and kept in the store (Postgres in
 * production), so a restart, or a free host waking up with a wiped disk, reuses it. One
 * registration at a time: visitors who arrive together wait for the same one.
 */
export function ensureClient(deps: Deps = defaults): Promise<Client> {
  pending ??= registerOnce(deps).finally(() => { pending = null; });
  return pending;
}

/** Forgets the in-process copy, as a restart does: for tests. */
export const forgetClientCache = () => { pending = null; };

async function registerOnce(deps: Deps): Promise<Client> {
  const st = await deps.store();
  const saved = await st.getValue<Client | null>(CLIENT_KEY, null);
  if (saved && saved.redirect_uri === redirectUri()) return saved;
  // A client from before the store held it (.keys/oauth-client.json) is moved over, not registered again.
  const old = deps.legacy();
  if (old && old.redirect_uri === redirectUri()) { await st.putValue(CLIENT_KEY, old); return old; }
  const res = await deps.fetch(REGISTER, {
    method: "POST",
    headers: { "content-type": "application/json", ...UA },
    body: JSON.stringify({
      client_name: "Unsay", redirect_uris: [redirectUri()], grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"], token_endpoint_auth_method: "client_secret_post", scope: SCOPE,
    }),
  });
  if (!res.ok) throw new PublicError(`Meko would not register the sign-in (${res.status}).`);
  const body = (await res.json()) as { client_id: string; client_secret?: string };
  if (!body.client_secret) throw new PublicError("Meko registered the sign-in without a client secret, which its token endpoint requires.");
  const client = { client_id: body.client_id, client_secret: body.client_secret, redirect_uri: redirectUri() };
  await st.putValue(CLIENT_KEY, client);
  return client;
}

export function pkce() {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge, state: randomBytes(16).toString("base64url") };
}

export function authorizeUrl(client: Client, challenge: string, state: string): string {
  const u = new URL(AUTHORIZE);
  for (const [k, v] of Object.entries({
    response_type: "code", client_id: client.client_id, redirect_uri: client.redirect_uri, scope: SCOPE,
    state, code_challenge: challenge, code_challenge_method: "S256", resource: RESOURCE,
  })) u.searchParams.set(k, v);
  return u.toString();
}

export type Tokens = { access_token: string; refresh_token?: string; expires_in?: number };

async function token(params: Record<string, string>): Promise<Tokens> {
  const client = await ensureClient();
  const res = await fetch(TOKEN, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", ...UA },
    body: new URLSearchParams({ ...params, client_id: client.client_id, client_secret: client.client_secret, resource: RESOURCE }),
  });
  if (!res.ok) throw new PublicError(`Meko sign-in failed at the token step (${res.status}).`);
  return (await res.json()) as Tokens;
}

export const exchangeCode = async (code: string, verifier: string) =>
  token({ grant_type: "authorization_code", code, redirect_uri: redirectUri(), code_verifier: verifier });

export const refresh = async (refreshToken: string) => token({ grant_type: "refresh_token", refresh_token: refreshToken });

export async function revoke(tok: string): Promise<void> {
  const client = await ensureClient();
  await fetch(REVOKE, {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", ...UA },
    body: new URLSearchParams({ token: tok, client_id: client.client_id, client_secret: client.client_secret }),
  }).catch(() => undefined);
}
