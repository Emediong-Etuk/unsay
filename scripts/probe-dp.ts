// Read-only: describe datapacks (no account fields printed).
import { loadEnv, Meko, Usage, freshId } from "./lib/meko.ts";
loadEnv();
const meko = await Meko.connect(new Usage("evidence/phase0b/usage.json", { context_search: 80, turns: 100 }));
for (const id of process.argv.slice(2)) {
  const r = await meko.call("datapack_describe", { conversation_id: freshId(), datapack_id: id, include_status: true }, "probe describe");
  console.log(id, JSON.stringify(r, (k, v) => (/email|user_id|owner_name/i.test(k) ? undefined : v)));
}
await meko.close();
