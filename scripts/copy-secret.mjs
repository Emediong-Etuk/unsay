// Puts a secret on the clipboard without showing it, for pasting into Render or GitHub.
//   npm run copy-secret -- .env.live DATABASE_URL     one key's value from an env file
//   npm run copy-secret -- .keys/unsay-signing.pem    a whole file (keeps its line breaks)
// Prints only how many characters were copied. Windows (clip), macOS (pbcopy), Linux (xclip).
// Only files inside the repo folder are read.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { parseEnv } from "node:util";
import { ROOT } from "./lib/launch.mjs";

const [file, key] = process.argv.slice(2);
const path = file ? resolve(ROOT, file) : "";
if (!file || relative(ROOT, path).startsWith("..") || !existsSync(path)) {
  console.log("Give a file in the repo folder, and for an env file the key name."); process.exit(1);
}
const text = readFileSync(path, "utf8");
const value = key ? parseEnv(text)[key] : text;
if (!value) { console.log(`${key ?? "That file"} is empty or not there.`); process.exit(1); }
const cmd = process.platform === "win32" ? ["clip"] : process.platform === "darwin" ? ["pbcopy"] : ["xclip", "-selection", "clipboard"];
const r = spawnSync(cmd[0], cmd.slice(1), { input: value });
if (r.status !== 0) { console.log("Could not reach the clipboard."); process.exit(1); }
console.log(`Copied ${value.length} characters${key ? ` (${key} from ${file})` : ` (${file})`}. Paste it, then copy something else to clear it.`);
