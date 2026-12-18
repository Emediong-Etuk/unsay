// Prepares unsay-phase0b-b2-new for demo step 2 (agreed by the owner on 18 Dec 2026):
// permanently deletes the 7 private test memories from the exact-text restore test,
// adds one harmless private memory as the Checker's control, and keeps the promoted
// Saltmarsh memory as the control for promoted memories. Only those 7 IDs are deleted.
import { writeFileSync, readFileSync } from "node:fs";
import { McpTransport, MekoReader, MekoWriter, WordsGuard, UsageMeter } from "../packages/core/src/index.ts";
import { CONTROL_MEMORY } from "../packages/core/src/checker-helpers.ts";

process.loadEnvFile(".env");
const DP = "779c2024-342e-49b4-aaae-6704b3390262";
const restore = JSON.parse(readFileSync("evidence/phase0b/restore_result.json", "utf8"));
if (restore.datapack_id !== DP) throw new Error("restore evidence is for another datapack");
const TO_DELETE: string[] = restore.a.map((x: { id: string }) => x.id);
const meter = new UsageMeter({ searches: 0, turns: 0 });
const t = new McpTransport({ apiKey: process.env.MEKO_API_KEY! });
const r = new MekoReader(t, new WordsGuard(), meter);
const w = new MekoWriter(t, new WordsGuard(), meter);
const out: Record<string, unknown> = { at: new Date().toISOString(), datapack_id: DP, to_delete: TO_DELETE };

const desc = await r.datapackDescribe(DP);
if (!desc.ok || desc.value.datapack_name !== "unsay-phase0b-b2-new") throw new Error("datapack check failed");
const list = async (promoted: boolean) => { const p = await r.memoryPage(DP, 1, 100, { promoted }); if (!p.ok) throw new Error(p.error.code); return p.value.rows; };
const before = await list(false);
const promoted = await list(true);
out.private_before = before.map((m) => ({ id: m.id, agent_id: m.agent_id }));
out.promoted_before = promoted.map((m) => ({ id: m.id, saltmarsh: m.data.includes("Saltmarsh") }));
out.others_not_touched = before.filter((m) => !TO_DELETE.includes(m.id)).map((m) => m.id);

out.deletes = [];
for (const id of TO_DELETE) {
  const m = before.find((x) => x.id === id);
  if (!m) { (out.deletes as unknown[]).push({ id, result: "not present" }); continue; }
  const d = await w.memoryDelete(DP, id, m.agent_id ?? "meko_agent");
  (out.deletes as unknown[]).push({ id, result: d.ok ? "deleted" : d.error.code });
}
const add = await w.memoryAdd(DP, "unsay_demo", CONTROL_MEMORY, { unsay_control: true });
const cid = add.ok ? add.value[0]?.id : undefined;
out.control_add = add.ok ? { id: cid, event: add.value[0]?.event } : { error: add.error.code };
if (cid) {
  const back = await w.memoryGetById(DP, cid, "unsay_demo");
  out.control_read_back_exact = back.ok && (back.value.memory ?? back.value.data) === CONTROL_MEMORY;
}
const after = await list(false);
out.private_after = after.map((m) => ({ id: m.id, agent_id: m.agent_id, is_control: m.id === cid }));
out.promoted_after = (await list(true)).map((m) => ({ id: m.id, saltmarsh: m.data.includes("Saltmarsh") }));
out.calls = meter.counts;
writeFileSync("evidence/demo/setup.json", JSON.stringify(out, null, 2) + "\n");
console.log(JSON.stringify({ deletes: out.deletes, others_not_touched: out.others_not_touched, control: out.control_add, exact: out.control_read_back_exact, private_after: (out.private_after as unknown[]).length, promoted_after: out.promoted_after, calls: out.calls }, null, 1));
await t.close();
