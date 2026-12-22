#!/usr/bin/env node
// Entry point: wires the command line to live Meko, the terminal, and files on this computer.
import { createPrivateKey, createPublicKey } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { createInterface } from "node:readline";
import { McpTransport, MekoReader, MekoWriter, WordsGuard, UsageMeter, FileJobStore, newKeyPair, publicKeyFile, realClock } from "@unsay/core";
import { main } from "./cli.ts";
import type { Deps, IO } from "./cli.ts";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const HOME = join(homedir(), ".unsay");

function terminal(): IO {
  // Lines from standard input when it is not a terminal (for scripts and pipes).
  let lines: AsyncIterator<string> | null = null;
  const nextLine = async () => {
    lines ??= createInterface({ input: process.stdin, terminal: false })[Symbol.asyncIterator]();
    const r = await lines.next();
    return r.done ? "" : r.value;
  };
  const tty = process.stdin.isTTY === true;
  return {
    out: (l) => process.stdout.write(`${l}\n`),
    err: (l) => process.stderr.write(`${l}\n`),
    async ask(q) {
      process.stdout.write(q);
      return nextLine();
    },
    async readWords(prompt) {
      process.stdout.write(prompt);
      if (!tty) return nextLine();
      // Hidden: raw mode, nothing echoed.
      return new Promise((done) => {
        let s = "";
        process.stdin.setRawMode(true);
        process.stdin.resume();
        const onData = (b: Buffer) => {
          for (const ch of b.toString("utf8")) {
            if (ch === "\r" || ch === "\n") { finish(); return; }
            if (ch === "\u0003") { process.stdin.setRawMode(false); process.stdout.write("\n"); process.exit(130); }
            if (ch === "\u007f" || ch === "\b") s = s.slice(0, -1);
            else s += ch;
          }
        };
        const finish = () => {
          process.stdin.off("data", onData);
          process.stdin.setRawMode(false);
          process.stdin.pause();
          process.stdout.write("\n");
          done(s);
        };
        process.stdin.on("data", onData);
      });
    },
  };
}

const term = terminal();

const deps: Deps = {
  async connect() {
    // The key: from .env in the repo folder if there is one, otherwise a hidden prompt.
    // Never from an argument. Never printed.
    const envFile = join(REPO, ".env");
    if (existsSync(envFile)) process.loadEnvFile(envFile);
    const accessToken = process.env["MEKO_ACCESS_TOKEN"];
    let apiKey = process.env["MEKO_API_KEY"];
    const keyFromEnvFile = !!apiKey && !accessToken;
    if (!apiKey && !accessToken) apiKey = (await term.readWords("Meko API key (hidden, not saved): ")).trim();
    if (!apiKey && !accessToken) throw new Error("No Meko API key. Put MEKO_API_KEY=... in the .env file in the repo folder, or type it at the prompt.");
    const t = new McpTransport(accessToken ? { accessToken } : { apiKey: apiKey! });
    const guard = new WordsGuard();
    const meter = new UsageMeter();
    // The owner's .env key is the hackathon account. When .env.live (the production database) is
    // here too, this run's calls go into the one tally the judges' floor is kept on. A tester's own
    // key never is: they have no .env.live.
    const countCalls = keyFromEnvFile && existsSync(join(REPO, ".env.live"))
      ? async (calls: Record<string, number>) => {
        const { countOnProduction, closeProductionCount } = await import("../../web/lib/store/count.ts");
        try { await countOnProduction(calls, "cli"); } finally { await closeProductionCount(); }
      }
      : undefined;
    return { t, r: new MekoReader(t, guard, meter), w: new MekoWriter(t, guard, meter), guard, meter, clock: realClock, ...(countCalls ? { countCalls } : {}) };
  },
  store: new FileJobStore(join(HOME, "jobs")),
  signingKey() {
    if (process.env["UNSAY_SIGNING_KEY_PEM"]) return { key: createPrivateKey(process.env["UNSAY_SIGNING_KEY_PEM"]), verifyHint: "npm run unsay -- verify <file> --key <your public key file>" };
    const repoKey = join(REPO, ".keys", "unsay-signing.pem");
    if (existsSync(repoKey)) return { key: createPrivateKey(readFileSync(repoKey, "utf8")), verifyHint: "npm run unsay -- verify <file>" };
    // Anyone else gets a key of their own, made once, kept in ~/.unsay.
    const own = join(HOME, "signing.pem");
    const pub = join(HOME, "unsay-public.json");
    if (!existsSync(own)) {
      mkdirSync(HOME, { recursive: true });
      const kp = newKeyPair();
      writeFileSync(own, kp.privateKey.export({ type: "pkcs8", format: "pem" }).toString(), { mode: 0o600 });
      writeFileSync(pub, JSON.stringify(publicKeyFile(kp.publicKey), null, 2));
    }
    const key = createPrivateKey(readFileSync(own, "utf8"));
    if (!existsSync(pub)) writeFileSync(pub, JSON.stringify(publicKeyFile(createPublicKey(key)), null, 2));
    return { key, verifyHint: `npm run unsay -- verify <file> --key ${pub}` };
  },
  saveReceipt(jobId, receipt) {
    const path = resolve(`unsay-receipt-${jobId}.json`);
    writeFileSync(path, JSON.stringify(receipt, null, 2));
    return path;
  },
  movesAllowed: process.env["UNSAY_ALLOW_MOVES"] === "1",
  verify(files, keyFile) {
    const args = [join(REPO, "scripts", "verify.mjs"), ...(keyFile ? ["--key", keyFile] : []), ...files];
    return spawnSync(process.execPath, args, { stdio: "inherit" }).status ?? 1;
  },
  ui() {
    if (!existsSync(join(REPO, "apps", "web", ".next"))) {
      process.stderr.write("Build the web app first: npm run build -w @unsay/web\n");
      return 1;
    }
    process.stdout.write("Unsay on http://localhost:3000 (Ctrl+C to stop)\n");
    return spawnSync("npm", ["run", "start", "-w", "@unsay/web"], { cwd: REPO, stdio: "inherit", shell: true }).status ?? 1;
  },
};

process.exitCode = await main(process.argv.slice(2), term, deps);
