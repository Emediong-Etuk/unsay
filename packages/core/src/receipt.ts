// Receipt (BUILD_PROMPT 6.7): JSON with keys in a fixed order, signed with Ed25519.
// It never contains the words. It contains the label only if the user allows it.
// scripts/verify.mjs checks it with no packages and no network.
import { createHash, generateKeyPairSync, sign as edSign, verify as edVerify, createPublicKey } from "node:crypto";
import type { KeyObject } from "node:crypto";
import type { CheckReport, StoreName, StoreResult } from "./checker.ts";
import { decide, worst } from "./checker.ts";

export const RECEIPT_VERSION = "unsay-receipt/1";

export const LIMITS_TEXT =
  "This shows that agents using this datapack could not retrieve these words at the times listed. After a move, it shows that access to the old datapack ended. Meko says it erases the data in the background, which we cannot see. It does not cover Meko's backups, internal change history or traces, the search log (kept 30 days), an agent session that is still open, files on someone's computer, or anyone who already saw it.";

export type OverallResult = StoreResult | "came_back";

/** `error` only on a step that failed: Meko's code and detail, with the words masked. */
export type ReceiptAction = { store: string; item: string; tool: string; result: string; at: string; error?: { code: string; detail?: string } };

export type ReceiptCheck = {
  store: StoreName;
  listing: { complete: boolean | null; read: number; total: number | null };
  control: { kind: string; found: boolean };
  questions_asked: number;
  found: { by_search: number; live: number; stored_only: number; teammate_only: number };
  remains_at: string[];
  result: StoreResult;
};

export type Receipt = {
  version: string;
  /** check: the first job. recheck: the Checker again, no removal. follow_up: a later removal and check. */
  kind: "check" | "recheck" | "follow_up";
  job_id: string;
  route: "clean_in_place" | "move" | "first_aid";
  started_at: string;
  ended_at: string;
  checked_at: string;
  datapack: string;
  old_datapack: string | null;
  label: string | null;
  questions: string[] | null;
  counts_before: Record<string, number>;
  counts_after: Record<string, number>;
  actions: ReceiptAction[];
  checks: ReceiptCheck[];
  old_datapack_refused: boolean | null;
  previous: string | null;
  result: OverallResult;
  limits: string;
};

export type SignedReceipt = Receipt & { signature: { alg: "Ed25519"; key_id: string; value: string } };

const RECEIPT_KEYS: (keyof Receipt)[] = [
  "version", "kind", "job_id", "route", "started_at", "ended_at", "checked_at", "datapack", "old_datapack", "label", "questions",
  "counts_before", "counts_after", "actions", "checks", "old_datapack_refused", "previous", "result", "limits",
];

/** Canonical JSON: object keys sorted, no spaces. verify.mjs uses the same function. */
export function canonical(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(",")}}`;
}

export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
export const hashId = (id: string) => `sha256:${sha256(id)}`;

/** Item keys look like "memory:<id>" or "conversation:<conv>:<msg>": hash everything after the store. */
export function hashKey(key: string): string {
  const i = key.indexOf(":");
  return i < 0 ? hashId(key) : `${key.slice(0, i)}:${hashId(key.slice(i + 1))}`;
}

const RESULT_RANK_OK: StoreResult[] = ["gone", "not_returned", "hidden_not_erased"];

/** Re-checks: the result becomes "It came back" if the words return after a better result. */
export function overallFor(checks: ReceiptCheck[], previousResult: OverallResult | null): OverallResult {
  const now = worst(checks.map((c) => c.result));
  if (previousResult && (RESULT_RANK_OK.includes(previousResult as StoreResult) || previousResult === "came_back") && now === "still_there") return "came_back";
  return now;
}

export function toReceiptChecks(report: CheckReport): ReceiptCheck[] {
  return report.stores.map((s) => ({
    store: s.store,
    listing: { ...s.listing },
    control: { ...s.control },
    questions_asked: s.questions,
    found: { by_search: s.found.bySearch, live: s.found.live, stored_only: s.found.storedOnly, teammate_only: s.found.teammateOnly },
    remains_at: s.where.map(hashKey),
    result: s.result,
  }));
}

export type BuildInput = {
  kind?: Receipt["kind"];
  jobId: string;
  route: Receipt["route"];
  startedAt: string;
  endedAt: string;
  datapackId: string;
  oldDatapackId?: string | null;
  /** Only if the user ticked the box. */
  label?: string | null;
  countsBefore: Record<string, number>;
  actions: { key: string; store: string; tool: string; result: string; at: string; error?: { code: string; detail?: string } | undefined }[];
  report: CheckReport;
  oldDatapackRefused?: boolean | null;
  previous?: SignedReceipt | null;
};

export function buildReceipt(i: BuildInput): Receipt {
  const checks = toReceiptChecks(i.report);
  const countsAfter: Record<string, number> = {};
  for (const c of checks) countsAfter[c.store] = c.found.by_search + c.found.live + c.found.stored_only;
  const r: Receipt = {
    version: RECEIPT_VERSION,
    kind: i.kind ?? (i.previous ? "recheck" : "check"),
    job_id: i.jobId,
    route: i.route,
    started_at: i.startedAt,
    ended_at: i.endedAt,
    checked_at: i.report.at,
    datapack: hashId(i.datapackId),
    old_datapack: i.oldDatapackId ? hashId(i.oldDatapackId) : null,
    label: i.label ?? null,
    questions: i.label ? i.report.questionTexts : null,
    counts_before: { ...i.countsBefore },
    counts_after: countsAfter,
    actions: i.actions.map((a) => ({ store: a.store, item: hashKey(a.key), tool: a.tool, result: a.result, at: a.at, ...(a.error ? { error: { ...a.error } } : {}) })),
    checks,
    old_datapack_refused: i.oldDatapackRefused ?? null,
    previous: i.previous ? receiptHash(i.previous) : null,
    result: overallFor(checks, i.previous?.result ?? null),
    limits: LIMITS_TEXT,
  };
  // Fixed key order in the stored JSON.
  return Object.fromEntries(RECEIPT_KEYS.map((k) => [k, r[k]])) as Receipt;
}

export function receiptHash(r: SignedReceipt): string {
  return `sha256:${sha256(canonical(r))}`;
}

export function keyId(publicKey: KeyObject): string {
  return sha256(publicKey.export({ type: "spki", format: "der" }).toString("base64")).slice(0, 16);
}

export function signReceipt(r: Receipt, privateKey: KeyObject): SignedReceipt {
  const pub = createPublicKey(privateKey);
  const value = edSign(null, Buffer.from(canonical(r)), privateKey).toString("base64");
  return { ...r, signature: { alg: "Ed25519", key_id: keyId(pub), value } };
}

export type Verification = { signature: boolean; resultsFollow: boolean; link: boolean | null; problems: string[] };

/** The same checks as scripts/verify.mjs. */
export function verifyReceipt(s: SignedReceipt, publicKey: KeyObject, previous?: SignedReceipt | null): Verification {
  const problems: string[] = [];
  const { signature, ...body } = s;
  const sigOk = signature?.alg === "Ed25519" && edVerify(null, Buffer.from(canonical(body)), publicKey, Buffer.from(signature.value, "base64"));
  if (!sigOk) problems.push("signature does not match");
  let follow = true;
  for (const c of s.checks) {
    const want = decide({ listing: c.listing, control: c.control, found: { bySearch: c.found.by_search, live: c.found.live, storedOnly: c.found.stored_only, teammateOnly: c.found.teammate_only } });
    if (want !== c.result) { follow = false; problems.push(`${c.store}: recorded ${c.result}, the checks give ${want}`); }
  }
  const want = overallFor(s.checks, previous?.result ?? null);
  if (want !== s.result) { follow = false; problems.push(`overall: recorded ${s.result}, the checks give ${want}`); }
  let link: boolean | null = null;
  if (s.previous !== null) {
    link = !!previous && receiptHash(previous) === s.previous;
    if (!link) problems.push("previous receipt missing or its hash does not match");
  }
  return { signature: sigOk, resultsFollow: follow, link, problems };
}

export function newKeyPair(): { privateKey: KeyObject; publicKey: KeyObject } {
  return generateKeyPairSync("ed25519");
}

/** The published form, at /.well-known/unsay-key.json and keys/unsay-public.json. */
export function publicKeyFile(publicKey: KeyObject) {
  return { alg: "Ed25519", key_id: keyId(publicKey), public_key_pem: publicKey.export({ type: "spki", format: "pem" }).toString() };
}
