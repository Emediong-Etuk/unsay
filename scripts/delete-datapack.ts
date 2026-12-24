// Permanently delete ONE datapack, only if its id and exact name both match.
//   node scripts/delete-datapack.ts <datapack_id> <exact name>
// Then confirms the id is refused, and records the result in evidence/phase0b/deletions.json.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { loadEnv, Meko, Usage, freshId } from "./lib/meko.ts";
import { PROTECTED } from "./lib/hackathon-run.ts";

loadEnv();
const [id, name] = process.argv.slice(2);
if (!id || !name) throw new Error("usage: node scripts/delete-datapack.ts <datapack_id> <exact name>");
if (name === "meko_default_datapack") throw new Error("Refusing to delete the default datapack.");
if (PROTECTED.includes(name) || /^unsay-(demo|phase0b)/.test(name)) throw new Error(`Refusing to delete ${name}: it is protected.`);
const meko = await Meko.connect(new Usage("evidence/phase0b/usage.json", { context_search: 80, turns: 100 }));
try {
  const list = await meko.call("datapack_list", { conversation_id: freshId() }, "delete: list");
  const dp = (Array.isArray(list) ? list : []).find((d: any) => d.datapack_id === id);
  if (!dp) throw new Error(`No datapack with id ${id}.`);
  if (dp.datapack_name !== name) throw new Error(`Name mismatch: ${id} is "${dp.datapack_name}", not "${name}". Nothing deleted.`);
  if (dp.grant !== "owner") throw new Error("Not the owner. Nothing deleted.");
  console.log(`About to delete: ${name} (${id})`);
  const reply = await meko.call("datapack_delete", { conversation_id: freshId(), datapack_id: id }, `delete ${name}`);
  const after = await meko.call("conversation_list", { datapack_id: id, limit: 1, conversation_id: freshId() }, "delete: confirm refused");
  const record = { at: new Date().toISOString(), datapack_id: id, name, reply, after_conversation_list: after,
    refused: JSON.stringify(after).includes("datapack_access_denied") };
  const path = "evidence/phase0b/deletions.json";
  const all = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : [];
  all.push(record);
  writeFileSync(path, JSON.stringify(all, null, 2));
  console.log(JSON.stringify(record, null, 1));
} finally {
  await meko.close();
}
