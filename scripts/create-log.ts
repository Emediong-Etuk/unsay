// Creates Unsay's own datapack, unsay-log, in account 1 (section 6.1), once.
// Conversation search is switched off before anything is saved, so our own records can
// always be cleaned in place. Safe to run again: it reuses an existing unsay-log.
//   node scripts/create-log.ts
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { loadEnv, Meko, Usage, freshId } from "./lib/meko.ts";

const OUT = "evidence/log/unsay-log.json";
const NAME = "unsay-log";

loadEnv();
mkdirSync("evidence/log", { recursive: true });
const s: any = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : { steps: [] };
const put = () => writeFileSync(OUT, JSON.stringify(s, null, 2));
const meko = await Meko.connect(new Usage("evidence/phase0b/usage.json", { context_search: 80, turns: 100 }));
try {
  if (!s.datapack_id) {
    const list = await meko.call("datapack_list", { conversation_id: freshId() }, "log list");
    const rows: any[] = list?.datapacks ?? list?.results ?? (Array.isArray(list) ? list : []);
    const have = rows.find((d) => d.datapack_name === NAME);
    if (have) {
      s.datapack_id = have.datapack_id; s.steps.push({ at: new Date().toISOString(), step: "found existing", datapack_id: have.datapack_id });
    } else {
      const r = await meko.call("datapack_create", {
        conversation_id: freshId(), name: NAME,
        description: "Unsay's own records: one conversation per job, decisions, lessons and receipts. Never the taken-back words.",
      }, "log create");
      s.steps.push({ at: new Date().toISOString(), step: "datapack_create", reply: r });
      s.datapack_id = r?.datapack_id;
      if (!s.datapack_id) { put(); throw new Error("datapack_create returned no id: stop"); }
    }
    put();
  }
  if (!s.opt_out) {
    const r = await meko.call("datapack_update", { conversation_id: freshId(), datapack_id: s.datapack_id, conversation_search_opt_out: true }, "log opt out");
    s.steps.push({ at: new Date().toISOString(), step: "datapack_update opt out", reply: r });
    const d = await meko.call("datapack_describe", { conversation_id: freshId(), datapack_id: s.datapack_id }, "log describe");
    // Keep safe fields only: the reply also holds a database connection string.
    s.describe = { conversation_search_opt_out: d?.conversation_search_opt_out, memory_count: d?.memory_count, knowledge_base_file_count: d?.knowledge_base_file_count };
    s.opt_out = d?.conversation_search_opt_out === true;
    put();
  }
  console.log(JSON.stringify({ datapack_id: s.datapack_id, opt_out: s.opt_out, describe: s.describe }));
} finally {
  await meko.close();
}
