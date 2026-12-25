// The live demo's client on a host with no .env (found on Render, 25 Dec 2026): the key comes from
// the environment, and an error never shows a server path to visitors. No Meko call is made: the
// transport is stubbed, and fetch fails the test if anything tries the network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { McpTransport } from "@unsay/core";
import { liveKey, liveTransport } from "../lib/demo.ts";
import { PublicError, shown, OUR_SIDE } from "../lib/public-error.ts";

const noNetwork = () => {
  const real = globalThis.fetch;
  globalThis.fetch = (() => { throw new Error("a test tried the network"); }) as typeof fetch;
  return () => { globalThis.fetch = real; };
};
const withKey = <T>(key: string | undefined, fn: () => T): T => {
  const before = process.env.MEKO_API_KEY;
  if (key === undefined) delete process.env.MEKO_API_KEY; else process.env.MEKO_API_KEY = key;
  try { return fn(); } finally { if (before === undefined) delete process.env.MEKO_API_KEY; else process.env.MEKO_API_KEY = before; }
};

test("the live branch builds its client from MEKO_API_KEY in the environment, with no .env present", () => {
  const root = mkdtempSync(join(tmpdir(), "unsay-noenv-"));
  const restore = noNetwork();
  try {
    assert.equal(existsSync(join(root, ".env")), false);
    const made: string[] = [];
    const t = withKey("test-key-from-env", () => liveTransport(root, (apiKey) => { made.push(apiKey); return { call: async () => { throw new Error("no call expected"); } } as never; }));
    assert.deepEqual(made, ["test-key-from-env"]);
    assert.ok(t);
    // The real transport too: building it makes no call.
    const real = withKey("test-key-from-env", () => liveTransport(root));
    assert.ok(real instanceof McpTransport);
  } finally { restore(); rmSync(root, { recursive: true, force: true }); }
});

test("a key already in the environment is used, and the .env file is not read", () => {
  const root = mkdtempSync(join(tmpdir(), "unsay-env-"));
  try {
    writeFileSync(join(root, ".env"), "MEKO_API_KEY=from-the-file\n");
    assert.equal(withKey("from-the-environment", () => liveKey(root)), "from-the-environment");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("locally, with no key in the environment, the key comes from .env when it exists", () => {
  const root = mkdtempSync(join(tmpdir(), "unsay-env-"));
  try {
    writeFileSync(join(root, ".env"), "MEKO_API_KEY=from-the-file\n");
    assert.equal(withKey(undefined, () => liveKey(root)), "from-the-file");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("no key and no .env: a plain error, never ENOENT, and visitors see a plain line", () => {
  const root = mkdtempSync(join(tmpdir(), "unsay-none-"));
  const logged: string[] = [];
  const realError = console.error;
  console.error = (...a: unknown[]) => { logged.push(a.join(" ")); };
  try {
    let caught: unknown;
    withKey(undefined, () => { try { liveKey(root); } catch (e) { caught = e; } });
    assert.ok(caught instanceof Error);
    assert.doesNotMatch((caught as Error).message, /ENOENT/);
    const line = shown(caught, `${OUR_SIDE} The recorded run is below.`, "test");
    assert.equal(line, "Something went wrong on our side. The recorded run is below.");
    assert.equal(logged.length, 1, "the detail goes to the server log");
  } finally { console.error = realError; rmSync(root, { recursive: true, force: true }); }
});

test("shown(): a server path stays in the log; messages for visitors pass through; the words are redacted in the log", () => {
  const logged: string[] = [];
  const realError = console.error;
  console.error = (...a: unknown[]) => { logged.push(a.join(" ")); };
  try {
    const enoent = Object.assign(new Error("ENOENT: no such file or directory, open '/opt/render/project/src/.env'"), { code: "ENOENT" });
    const line = shown(enoent, "plain line", "demo start");
    assert.equal(line, "plain line");
    assert.doesNotMatch(line, /opt\/render|ENOENT/);
    assert.match(logged[0]!, /\/opt\/render\/project\/src\/\.env/);
    assert.equal(shown(new PublicError("The live demo is switched off."), "plain line", "x"), "The live demo is switched off.");
    shown(new Error("failed while handling Blue-Heron-77"), "plain line", "scan", ["blue-heron-77"]);
    assert.doesNotMatch(logged.at(-1)!, /heron/i);
    assert.match(logged.at(-1)!, /\[the words\]/);
  } finally { console.error = realError; }
});
