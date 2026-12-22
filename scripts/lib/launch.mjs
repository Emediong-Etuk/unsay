// Shared by npm run demo and npm run live: builds the site if it is missing or older than the
// source, then starts Next.js with this Node and the given environment, without a shell, so it
// works the same in CMD, PowerShell and bash.
import { spawnSync, spawn } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const WEB = join(ROOT, "apps", "web");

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

/** args: the script's own arguments (--port, --rebuild). env: variables to set; undefined removes one. */
export function launch(args, env, banner) {
  const port = args.includes("--port") ? args[args.indexOf("--port") + 1] : "3000";
  const next = createRequire(join(WEB, "package.json")).resolve("next/dist/bin/next");
  const built = join(WEB, ".next", "BUILD_ID");
  const sources = Math.max(...["app", "components", "lib"].map((d) => newest(join(WEB, d))), newest(join(ROOT, "packages", "core", "src")));
  if (args.includes("--rebuild") || !existsSync(built) || statSync(built).mtimeMs < sources) {
    console.log("Building the site (about a minute, once)...");
    const b = spawnSync(process.execPath, [next, "build"], { cwd: WEB, stdio: "inherit" });
    if (b.status !== 0) process.exit(b.status ?? 1);
  }
  const full = { ...process.env };
  for (const [k, v] of Object.entries(env)) { if (v === undefined) delete full[k]; else full[k] = v; }
  console.log(banner(port));
  const child = spawn(process.execPath, [next, "start", "--port", port], { cwd: WEB, stdio: "inherit", env: full });
  const stop = () => child.kill();
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  child.on("exit", (code) => process.exit(code ?? 0));
}
