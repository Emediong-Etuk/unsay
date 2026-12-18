#!/usr/bin/env node
// Checks Unsay receipts offline. One file, no packages, no network (BUILD_PROMPT 10).
//
//   node scripts/verify.mjs receipt.json
//   node scripts/verify.mjs first.json recheck-1.json recheck-2.json   (oldest first)
//   node scripts/verify.mjs --key keys/unsay-public.json receipt.json
//
// It checks: the Ed25519 signature, the hash link to the previous receipt, and that every
// store's result and the overall result follow from the recorded checks.
import { readFileSync } from "node:fs";
import { createHash, createPublicKey, verify } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ORDER = ["still_there", "cant_tell", "waiting_on_someone_else", "hidden_not_erased", "not_returned", "gone"];
const WORDS = {
  still_there: "Still there", cant_tell: "Can't tell", waiting_on_someone_else: "Waiting on someone else",
  hidden_not_erased: "Hidden, not erased", not_returned: "No agent search returned it", gone: "Gone", came_back: "It came back",
};

function canonical(v) {
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  return `{${Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(",")}}`;
}
const sha256 = (s) => createHash("sha256").update(s).digest("hex");

// The table in BUILD_PROMPT 6.5.
function decide(c) {
  const f = c.found;
  if (f.by_search > 0) return "still_there";
  if (f.live > 0) return f.live === f.teammate_only ? "waiting_on_someone_else" : "still_there";
  if (c.listing.complete === false) return "cant_tell";
  if (!c.control.found) return "cant_tell";
  if (f.stored_only > 0) return "hidden_not_erased";
  if (c.listing.complete === null) return "not_returned";
  return "gone";
}
function overall(checks, previousResult) {
  const now = checks.length ? ORDER[Math.min(...checks.map((c) => ORDER.indexOf(c.result)))] : "cant_tell";
  if (previousResult && ["gone", "not_returned", "hidden_not_erased", "came_back"].includes(previousResult) && now === "still_there") return "came_back";
  return now;
}

const args = process.argv.slice(2);
let keyPath = join(dirname(fileURLToPath(import.meta.url)), "..", "keys", "unsay-public.json");
const files = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--key") keyPath = args[++i];
  else files.push(args[i]);
}
if (files.length === 0) {
  console.error("usage: node scripts/verify.mjs [--key public-key.json] receipt.json [later-recheck.json ...]");
  process.exit(2);
}

const keyFile = JSON.parse(readFileSync(keyPath, "utf8"));
const publicKey = createPublicKey(keyFile.public_key_pem);
let allOk = true;
let previous = null;

for (const file of files) {
  const r = JSON.parse(readFileSync(file, "utf8"));
  const problems = [];
  const { signature, ...body } = r;

  let sigOk = false;
  if (!signature || signature.alg !== "Ed25519") problems.push("no Ed25519 signature");
  else if (signature.key_id !== keyFile.key_id) problems.push(`signed with key ${signature.key_id}, but the key given is ${keyFile.key_id}`);
  else sigOk = verify(null, Buffer.from(canonical(body)), publicKey, Buffer.from(signature.value, "base64"));
  if (signature && !sigOk && !problems.length) problems.push("signature does not match: the receipt was changed or signed by another key");

  for (const c of r.checks ?? []) {
    const want = decide(c);
    if (want !== c.result) problems.push(`${c.store}: recorded "${WORDS[c.result] ?? c.result}", but the recorded checks give "${WORDS[want]}"`);
  }
  const want = overall(r.checks ?? [], previous ? previous.result : null);
  if (want !== r.result) problems.push(`overall: recorded "${WORDS[r.result] ?? r.result}", but the recorded checks give "${WORDS[want]}"`);

  if (r.previous !== null && r.previous !== undefined) {
    if (!previous) problems.push("this is a re-check: give the previous receipt first");
    else if (`sha256:${sha256(canonical(previous))}` !== r.previous) problems.push("the previous receipt's hash does not match the link");
  } else if (previous) problems.push("this receipt does not link to the one before it");

  const ok = problems.length === 0;
  allOk &&= ok;
  console.log(`${ok ? "OK  " : "FAIL"} ${file}`);
  console.log(`     job ${r.job_id}, ${r.kind}, checked ${r.checked_at}, result: ${WORDS[r.result] ?? r.result}`);
  console.log(`     signature: ${sigOk ? "valid" : "INVALID"}, results follow from checks: ${problems.some((p) => p.includes("recorded")) ? "NO" : "yes"}${r.previous ? `, link: ${problems.some((p) => p.includes("previous") || p.includes("link")) ? "BROKEN" : "ok"}` : ""}`);
  for (const p of problems) console.log(`     - ${p}`);
  previous = r;
}
process.exit(allOk ? 0 : 1);
