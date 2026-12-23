// scripts/live-jobs.ts on the fake server: a job whose clean fails keeps Meko's code and detail,
// and --follow-up records a second result apart, with a receipt chained to the first.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { receiptHash } from "../../../packages/core/src/index.ts";
import type { SignedReceipt } from "../../../packages/core/src/index.ts";

test("runner: the failed clean's error is kept; the follow-up is chained and the first result stays", () => {
  const dir = mkdtempSync(join(tmpdir(), "unsay-fu-"));
  try {
    const out = join(dir, "jobs.json");
    execFileSync(process.execPath, [join(import.meta.dirname, "..", "..", "..", "scripts", "live-jobs.ts"), "--fake", "3", "--fault", "clean-fail", "--follow-up", "2", "--out", out], { stdio: "ignore", env: { ...process.env, NODE_NO_WARNINGS: "1" } });
    const text = readFileSync(out, "utf8");
    const f = JSON.parse(text);
    const j2 = f.jobs.find((j: { job: number }) => j.job === 2);
    assert.equal(j2.result, "hidden_not_erased", "the first result is kept as it was");
    const failed = j2.outcomes.find((o: { outcome: string }) => o.outcome === "failed");
    assert.equal(failed.error.code, "INTERNAL_ERROR");
    assert.match(failed.error.detail, /•••/, "the code is masked in the detail");
    assert.equal(j2.receipt.actions.find((a: { result: string }) => a.result === "failed").error.code, "INTERNAL_ERROR");
    assert.equal(j2.follow_ups.length, 1);
    const fu = j2.follow_ups[0];
    assert.equal(fu.kind, "follow_up");
    assert.equal(fu.first_result, "hidden_not_erased");
    assert.equal(fu.result, "gone");
    assert.equal(fu.receipt.kind, "follow_up");
    assert.equal(fu.receipt.previous, receiptHash(j2.receipt as SignedReceipt));
    assert.deepEqual(f.results, { gone: 2, hidden_not_erased: 1 }, "follow-ups do not change the first-try tally");
    assert.ok(!/\b[A-Z0-9]{3}-[A-Z0-9]{4}\b/.test(text), "no code is recorded anywhere");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
