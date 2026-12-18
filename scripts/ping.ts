// Read-only connection check: lists datapacks. Prints names and ids only.
import { loadEnv, Meko, Usage, freshId } from "./lib/meko.ts";

loadEnv();
const usage = new Usage("evidence/phase0b/usage.json", { context_search: 80, turns: 60 });
const meko = await Meko.connect(usage);
const res = await meko.call("datapack_list", { conversation_id: freshId() }, "ping");
console.log(JSON.stringify(res, null, 2).slice(0, 4000));
await meko.close();
