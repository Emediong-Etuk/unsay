// npm run demo: builds the site if needed, then starts it in fake mode (no Meko account, no
// live calls) on http://localhost:3000. Works the same in CMD, PowerShell and bash: it sets the
// variable itself and runs Next.js with this Node, without a shell.
//   npm run demo                 build if missing or older than the source, then start
//   npm run demo -- --port 3005  another port
//   npm run demo -- --rebuild    always build first
import { spawnSync, spawn } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const WEB = join(ROOT, "apps", "web");
const args = process.argv.slice(2);
const port = args.includes("--port") ? args[args.indexOf("--port") + 1] : "3000";
const next = createRequire(join(WEB, "package.json")).resolve("next/dist/bin/next");

const newest = (dir) => {
  let t = 0;
  if (!existsSync(dir)) return t;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name === ".next" || e.name.startsWith(".")) continue;
    const p = join(dir, e.name);
    t = Math.max(t, e.isDirectory() ? newest(p) : statSync(p).mtimeMs);
  }
  return t;
};
const built = join(WEB, ".next", "BUILD_ID");
const sources = Math.max(...["app", "components", "lib"].map((d) => newest(join(WEB, d))), newest(join(ROOT, "packages", "core", "src")));
if (args.includes("--rebuild") || !existsSync(built) || statSync(built).mtimeMs < sources) {
  console.log("Building the site (about a minute, once)...");
  const b = spawnSync(process.execPath, [next, "build"], { cwd: WEB, stdio: "inherit" });
  if (b.status !== 0) process.exit(b.status ?? 1);
}
console.log(`Unsay in fake mode: http://localhost:${port}  (no Meko account needed; Ctrl+C to stop)`);
const child = spawn(process.execPath, [next, "start", "--port", port], { cwd: WEB, stdio: "inherit", env: { ...process.env, UNSAY_FAKE_MEKO: "1" } });
const stop = () => child.kill();
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
child.on("exit", (code) => process.exit(code ?? 0));
