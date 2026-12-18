// Read-only: show what conversation_get returns for one conversation (messages only, no account fields).
import { loadEnv, Meko, Usage } from "./lib/meko.ts";
loadEnv();
const [dp, conv, agent] = process.argv.slice(2);
const meko = await Meko.connect(new Usage("evidence/phase0b/usage.json", { context_search: 80, turns: 60 }));
const res = await meko.call("conversation_get", { conversation_id: conv, agent_id: agent, datapack_id: dp, include_messages: true, limit: 100 }, "probe conversation_get");
const strip = (o: any): any => JSON.parse(JSON.stringify(o, (k, v) => (/email|user_id/i.test(k) ? undefined : v)));
console.log(JSON.stringify(strip(res), null, 1).slice(0, 2500));
await meko.close();
