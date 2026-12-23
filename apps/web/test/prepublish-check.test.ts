// npm run prepublish-check finds a secret that was committed and later removed, and never prints it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomBytes } from "node:crypto";

const SCRIPT = join(import.meta.dirname, "..", "..", "..", "scripts", "prepublish-check.mjs");

test("a secret from .env committed in an old commit is found by name, without its value", () => {
  const dir = mkdtempSync(join(tmpdir(), "unsay-pp-"));
  const g = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@users.noreply.github.com", ...a], { cwd: dir, stdio: "pipe" });
  try {
    g("init", "-q");
    const secret = `s3cr3t-${randomBytes(12).toString("hex")}`;
    const host = `ep-${randomBytes(4).toString("hex")}-pooler.eu-west-2.aws.neon.tech`;
    writeFileSync(join(dir, ".env"), `MEKO_API_KEY=${secret}\nDATABASE_URL=postgresql://u:pw${randomBytes(6).toString("hex")}@${host}/db\n`);
    writeFileSync(join(dir, ".gitignore"), ".env\n");
    writeFileSync(join(dir, "a.ts"), `const k = "${secret}";\n`);
    g("add", "a.ts", ".gitignore"); g("commit", "-q", "-m", "one");
    writeFileSync(join(dir, "a.ts"), "const k = process.env.MEKO_API_KEY;\n");
    mkdirSync(join(dir, "docs"));
    writeFileSync(join(dir, "docs", "n.md"), `host: ${host.replace("-pooler", "")}\n`);
    g("add", "."); g("commit", "-q", "-m", "two");
    const r = spawnSync(process.execPath, [SCRIPT, "--repo", dir], { encoding: "utf8" });
    assert.equal(r.status, 1);
    assert.match(r.stdout, /value of MEKO_API_KEY from \.env: a\.ts line 1/);
    assert.match(r.stdout, /host \(without -pooler\) in DATABASE_URL from \.env: docs\/n\.md/);
    assert.ok(!r.stdout.includes(secret) && !r.stdout.includes(host.replace("-pooler", "")), "no value is printed");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
