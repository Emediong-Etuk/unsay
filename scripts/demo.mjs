// npm run demo: builds the site if needed, then starts it in fake mode (no Meko account, no
// live calls) on http://localhost:3000. Works the same in CMD, PowerShell and bash.
//   npm run demo                 build if missing or older than the source, then start
//   npm run demo -- --port 3005  another port
//   npm run demo -- --rebuild    always build first
import { launch } from "./lib/launch.mjs";

launch(process.argv.slice(2), { UNSAY_FAKE_MEKO: "1", UNSAY_ENV_FILE: undefined },
  (port) => `Unsay in fake mode: http://localhost:${port}  (no Meko account needed; Ctrl+C to stop)`);
