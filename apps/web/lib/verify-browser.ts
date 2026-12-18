// The same checks as scripts/verify.mjs, in the browser: signature (WebCrypto Ed25519),
// results follow from the checks, and the re-check link.
const ORDER = ["still_there", "cant_tell", "waiting_on_someone_else", "hidden_not_erased", "not_returned", "gone"];

type Check = { store: string; result: string; listing: { complete: boolean | null }; control: { found: boolean }; found: { by_search: number; live: number; stored_only: number; teammate_only: number } };
type AnyReceipt = { signature?: { alg: string; key_id: string; value: string }; checks?: Check[]; result: string; previous: string | null } & Record<string, unknown>;

export function canonical(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(",")}}`;
}

export function decide(c: Check): string {
  const f = c.found;
  if (f.by_search > 0) return "still_there";
  if (f.live > 0) return f.live === f.teammate_only ? "waiting_on_someone_else" : "still_there";
  if (c.listing.complete === false) return "cant_tell";
  if (!c.control.found) return "cant_tell";
  if (f.stored_only > 0) return "hidden_not_erased";
  if (c.listing.complete === null) return "not_returned";
  return "gone";
}

export function overall(checks: Check[], previousResult: string | null): string {
  const now = checks.length ? ORDER[Math.min(...checks.map((c) => ORDER.indexOf(c.result)))]! : "cant_tell";
  if (previousResult && ["gone", "not_returned", "hidden_not_erased", "came_back"].includes(previousResult) && now === "still_there") return "came_back";
  return now;
}

const b64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export type BrowserVerification = { signature: boolean | "unsupported"; resultsFollow: boolean; problems: string[] };

export async function verifyInBrowser(r: AnyReceipt, key: { key_id: string; public_key_pem: string }, previous?: AnyReceipt | null): Promise<BrowserVerification> {
  const problems: string[] = [];
  const { signature, ...body } = r;
  let sig: boolean | "unsupported" = false;
  if (!signature || signature.alg !== "Ed25519") problems.push("no Ed25519 signature");
  else if (signature.key_id !== key.key_id) problems.push("signed with a different key");
  else {
    try {
      const der = b64(key.public_key_pem.replace(/-----[^-]+-----/g, "").replace(/\s+/g, ""));
      const pub = await crypto.subtle.importKey("spki", der, { name: "Ed25519" }, false, ["verify"]);
      sig = await crypto.subtle.verify({ name: "Ed25519" }, pub, b64(signature.value), new TextEncoder().encode(canonical(body)));
      if (!sig) problems.push("signature does not match: the receipt was changed");
    } catch {
      sig = "unsupported";
      problems.push("this browser cannot check Ed25519 signatures; use scripts/verify.mjs");
    }
  }
  let follow = true;
  for (const c of r.checks ?? []) if (decide(c) !== c.result) { follow = false; problems.push(`${c.store}: the recorded checks give a different result`); }
  if (overall(r.checks ?? [], previous?.result ?? null) !== r.result) { follow = false; problems.push("the overall result does not follow from the checks"); }
  return { signature: sig, resultsFollow: follow, problems };
}
