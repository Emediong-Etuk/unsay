// Before the repo is made public: scans the WHOLE git history (every blob of every commit on every
// ref, every commit message, every author and committer) for secrets. It never prints a value:
// each finding is its kind, where it is (path, line, commits), and for values from .env files the
// variable's name only.
//   npm run prepublish-check        exit 0 if nothing is found, 1 otherwise
// What it looks for:
//   - every secret-looking value in .env and .env.live (by variable name: KEY, SECRET, TOKEN,
//     PASSWORD, DATABASE_URL...), plus each database address's host and password on their own;
//   - the signing key in .keys/ (its private key body), and any PEM private key;
//   - shapes: Postgres addresses with a password, Neon hosts and passwords, GitHub, AWS, Slack,
//     OpenAI/Anthropic-style keys, bearer tokens, JWTs;
//   - files that should never be committed (.env*, *.pem, .keys/, .data/);
//   - personal email addresses in files, commit messages and commit authors.
// The secret values are read into memory only, compared, and dropped. Patterns are built from
// pieces so this file does not match itself.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const ROOT = process.argv.includes("--repo") ? process.argv[process.argv.indexOf("--repo") + 1] : join(import.meta.dirname, "..");
// --rev <rev> scans only that history (for example master, before a push); the default is every ref.
const REV = process.argv.includes("--rev") ? process.argv[process.argv.indexOf("--rev") + 1] : null;
const git = (...a) => execFileSync("git", a, { cwd: ROOT, maxBuffer: 1 << 30 }).toString();

// ---------- the exact values to look for (never printed)
const exact = []; // { label, value }
const SECRETISH = /KEY|SECRET|TOKEN|PASS|PWD|DATABASE_URL|PRIVATE|CREDENTIAL|AUTH/i;
function readEnv(file) {
  const p = join(ROOT, file);
  if (!existsSync(p)) return 0;
  let n = 0;
  for (const line of readFileSync(p, "utf8").split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][\w]*)\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    const name = m[1];
    const value = m[2].trim().replace(/^(['"])(.*)\1$/, "$2");
    if (!SECRETISH.test(name) || value.length < 8) continue;
    exact.push({ label: `value of ${name} from ${file}`, value }); n++;
    try {
      const u = new URL(value);
      if (u.password && u.password.length >= 6) exact.push({ label: `password in ${name} from ${file}`, value: decodeURIComponent(u.password) });
      if (u.hostname && u.hostname.includes(".")) exact.push({ label: `host in ${name} from ${file}`, value: u.hostname });
      if (u.hostname.includes("-pooler")) exact.push({ label: `host (without -pooler) in ${name} from ${file}`, value: u.hostname.replace("-pooler", "") });
    } catch { /* not a URL */ }
  }
  return n;
}
const envCounts = { ".env": readEnv(".env"), ".env.live": readEnv(".env.live") };
let keyFiles = 0;
const keysDir = join(ROOT, ".keys");
if (existsSync(keysDir)) {
  for (const f of readdirSync(keysDir)) {
    const text = readFileSync(join(keysDir, f), "utf8");
    if (text.includes("PRIVATE KEY")) {
      const body = text.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
      if (body.length >= 32) { exact.push({ label: `private key in .keys/${f}`, value: body }); keyFiles++; }
      // A key can also be committed wrapped differently: look for its longest line too.
      const longest = text.split(/\r?\n/).filter((l) => !l.startsWith("-----")).sort((a, b) => b.length - a.length)[0];
      if (longest && longest.length >= 32) exact.push({ label: `private key line in .keys/${f}`, value: longest.trim() });
    } else if (/secret|client/i.test(f)) {
      for (const m of text.matchAll(/"(?:client_secret|secret|token|key)"\s*:\s*"([^"]{12,})"/gi)) exact.push({ label: `secret in .keys/${f}`, value: m[1] });
    }
  }
}

// ---------- shapes (built from pieces so this file does not match itself)
const B = "-----BEGIN", E = "PRIVATE KEY-----";
const SHAPES = [
  ["PEM private key", new RegExp(`${B} ?(?:[A-Z]+ )*${E}`)],
  ["Postgres address with a password", /postgres(?:ql)?:\/\/[^\s:@/'"`]+:[^\s@'"`]+@[^\s/'"`]+/],
  ["Neon host", new RegExp(`[a-z0-9-]+\\.[a-z0-9-]+\\.aws\\.neon\\.${"tech"}`)],
  ["Neon password", new RegExp(`\\b${"npg"}_[A-Za-z0-9]{10,}`)],
  ["GitHub token", new RegExp(`\\b(?:${"gh"}[pousr]_[A-Za-z0-9]{30,}|github_${"pat"}_[A-Za-z0-9_]{40,})`)],
  ["AWS access key", new RegExp(`\\b${"AK"}IA[0-9A-Z]{16}\\b`)],
  ["Slack token", new RegExp(`\\bxox[${"bpa"}]-[A-Za-z0-9-]{10,}`)],
  ["API key shaped like sk-…", new RegExp(`\\b${"sk"}-(?:ant-|proj-)?[A-Za-z0-9_-]{24,}`)],
  ["Bearer token", /\b[Bb]earer\s+[A-Za-z0-9._~+/-]{24,}=*/],
  ["JWT", /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/],
  ["personal email address", /\b[A-Za-z0-9._%+-]+@(?:gmail|googlemail|yahoo|outlook|hotmail|icloud|proton(?:mail)?|live|aol)\.[a-z.]+\b/i],
];
// Placeholders in docs and tests (example hosts, reserved .invalid names, obviously made-up test
// keys) are listed apart, not as findings.
const PLACEHOLDER = /user(name)?:pass(word)?@|:password@|:secret@|:\*+@|<[^>]+>@|\$\{|example|localhost|127\.0\.0\.1|@host\b|:pw@|:x@|xxxx|\.invalid\b|ABCDEFGH|12345678|EXAMPLE/i;

const BAD_PATH = /(^|\/)\.env(\.[^/]*)?$|\.pem$|(^|\/)\.keys\/|(^|\/)\.data\/|id_rsa|\.p12$|\.pfx$/;
const OK_PATH = /(^|\/)\.env\.example$/;

// ---------- every blob in history, and which commits hold it
const commits = git("rev-list", ...(REV ? [REV] : ["--all"])).trim().split("\n").filter(Boolean);
const blobPaths = new Map(); // blob -> Set(path)
const blobCommits = new Map(); // blob -> [commit]
for (const c of commits) {
  for (const line of git("ls-tree", "-r", "--full-tree", c).split("\n")) {
    const m = /^\d+ blob ([0-9a-f]+)\t(.+)$/.exec(line);
    if (!m) continue;
    (blobPaths.get(m[1]) ?? blobPaths.set(m[1], new Set()).get(m[1])).add(m[2]);
    (blobCommits.get(m[1]) ?? blobCommits.set(m[1], []).get(m[1])).push(c);
  }
}
const blobs = [...blobPaths.keys()];
const batch = spawnSync("git", ["cat-file", "--batch"], { cwd: ROOT, input: blobs.join("\n") + "\n", maxBuffer: 2 ** 31 });
const out = batch.stdout;
const contents = new Map();
for (let i = 0, k = 0; k < blobs.length; k++) {
  const nl = out.indexOf(10, i);
  const [sha, , size] = out.subarray(i, nl).toString().split(" ");
  const n = Number(size);
  contents.set(sha, out.subarray(nl + 1, nl + 1 + n));
  i = nl + 1 + n + 1;
}

const findings = [], placeholders = [];
// A made-up key in a test: a PEM header, its body and its footer on one source line (written with
// "\n"), in a test folder, with a body far too short for any real key (an Ed25519 key's body is 64
// characters; RSA's are longer). Such a line is listed as a placeholder. A real-length body, a key
// outside a test folder, and the exact key from .keys/ are still findings.
const TEST_PATH = /(^|\/)(test|tests|e2e)\//;
const fakeTestKey = (path, line, m) => {
  if (!TEST_PATH.test(path)) return false;
  const rest = line.slice(m.index + m[0].length);
  const b = /^(?:\\n|\s)*([A-Za-z0-9+/=]*)(?:\\n|\s)*-----END /.exec(rest);
  return !!b && b[1].length < 40;
};
const short = (c) => c.slice(0, 7);
const where = (sha) => { const cs = blobCommits.get(sha) ?? []; return { commits: cs.length, newest: short(cs[0] ?? ""), oldest: short(cs.at(-1) ?? "") }; };
const add = (list, kind, path, line, sha) => list.push({ kind, path, line, ...where(sha) });

for (const [sha, paths] of blobPaths) {
  const ps = [...paths];
  for (const p of ps) if (BAD_PATH.test(p) && !OK_PATH.test(p)) add(findings, "file that should never be committed", p, null, sha);
  const buf = contents.get(sha);
  if (!buf || buf.includes(0)) continue; // binary
  const text = buf.toString("utf8");
  const lines = text.split("\n");
  const lineOf = (idx) => text.slice(0, idx).split("\n").length;
  const path = ps.join(", ");
  for (const { label, value } of exact) {
    const idx = text.indexOf(value);
    if (idx >= 0) add(findings, label, path, lineOf(idx), sha);
  }
  for (const [kind, re] of SHAPES) {
    lines.forEach((l, i) => {
      const m = re.exec(l);
      if (!m) return;
      if (kind === "personal email address" && /noreply|example/i.test(m[0])) return;
      // A value spliced into a template (`${...}` just before it) is built at run time, not stored.
      const ctx = l.slice(Math.max(0, m.index - 40), m.index + m[0].length);
      const fake = kind === "PEM private key" && ps.every((p) => fakeTestKey(p, l, m));
      add(fake || PLACEHOLDER.test(m[0]) || /\$\{[^}]*\}[\w.-]*$/.test(l.slice(Math.max(0, m.index - 40), m.index + 1)) && ctx.includes("${") ? placeholders : findings, kind, path, i + 1, sha);
    });
  }
}

// ---------- commit messages, authors and committers
const META = git("log", ...(REV ? [REV] : ["--all"]), "--format=%H%x00%an%x00%ae%x00%cn%x00%ce%x00%B%x01");
const people = { authorEmails: new Set(), personal: new Set() };
for (const rec of META.split("\x01")) {
  const [h, , ae, , ce, body] = rec.replace(/^\n/, "").split("\x00");
  if (!h) continue;
  for (const e of [ae, ce]) { people.authorEmails.add(e); if (!/noreply/i.test(e)) people.personal.add(e); }
  for (const { label } of exact.filter((x) => body?.includes(x.value))) findings.push({ kind: `${label} (in a commit message)`, path: "(commit message)", line: null, commits: 1, newest: short(h), oldest: short(h) });
  for (const [kind, re] of SHAPES) {
    const m = body && re.exec(body);
    if (m && !(kind === "personal email address" && /noreply|example/i.test(m[0])) && !PLACEHOLDER.test(m[0])) findings.push({ kind: `${kind} (in a commit message)`, path: "(commit message)", line: null, commits: 1, newest: short(h), oldest: short(h) });
  }
}

// ---------- report (no values)
console.log(`Scanned ${commits.length} commits on ${REV ? REV : "all refs"}, ${blobs.length} distinct files across history, and every commit message.`);
console.log(`Exact values looked for: ${envCounts[".env"]} from .env, ${envCounts[".env.live"]} from .env.live, ${keyFiles} private key(s) from .keys/ (plus hosts and passwords from database addresses). Values are never printed.`);
const group = (list) => {
  const m = new Map();
  for (const f of list) { const k = `${f.kind} | ${f.path}${f.line ? `:${f.line}` : ""}`; if (!m.has(k)) m.set(k, f); }
  return [...m.values()];
};
const F = group(findings), P = group(placeholders);
if (F.length) {
  console.log(`\nFOUND ${F.length}:`);
  for (const f of F) console.log(`  - ${f.kind}: ${f.path}${f.line ? ` line ${f.line}` : ""} (in ${f.commits} commit(s), ${f.oldest}${f.commits > 1 ? ` to ${f.newest}` : ""})`);
} else console.log("\nNo secrets found in any commit.");
if (P.length) {
  console.log(`\nPlaceholders (example values, not secrets; check they are only examples): ${P.length}`);
  for (const f of P) console.log(`  - ${f.kind}: ${f.path} line ${f.line}`);
}
console.log(`\nCommit authors and committers: ${people.authorEmails.size} distinct email(s), ${people.personal.size} not a noreply address.`);
if (people.personal.size) console.log("  Making the repo public publishes these addresses with every commit. GitHub's noreply address avoids that (it would mean rewriting history, which needs your OK).");
process.exit(F.length ? 1 : 0);
