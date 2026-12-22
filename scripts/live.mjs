// npm run live: builds the site if needed, then starts it with live Meko on the production
// database (DATABASE_URL in .env.live), on http://localhost:3000. Works the same in CMD,
// PowerShell and bash. The live demo, which spends the account's one-time allowance, stays off
// unless --demo-on is passed.
//   npm run live                   live Meko, production database, live demo off
//   npm run live -- --demo-on      the same, with the live demo on (localhost visitors only)
//   npm run live -- --port 3005    another port;  --rebuild  always build first
// Your own datapack pages use the Meko key you give in the browser, so they work with the demo off.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { launch, ROOT } from "./lib/launch.mjs";

const args = process.argv.slice(2);
if (!existsSync(join(ROOT, ".env.live"))) {
  console.log("No .env.live in the repo folder. Put the production DATABASE_URL in it first (docs/STORAGE.md).");
  process.exit(1);
}
const demoOn = args.includes("--demo-on");
launch(args, {
  UNSAY_FAKE_MEKO: undefined,       // never fake mode here
  UNSAY_ENV_FILE: ".env.live",      // the production database; only DATABASE_URL is read from it
  UNSAY_STORE: undefined,
  UNSAY_DATA_DIR: undefined,
  UNSAY_DEMO_LIVE: demoOn ? "1" : "0",
}, (port) => `Unsay with live Meko, on the production database: http://localhost:${port}\n` +
  `Live demo: ${demoOn ? "ON (spends the account's allowance, down to the judges' floor)" : "off (pass -- --demo-on to switch it on)"}. Ctrl+C to stop.`);
