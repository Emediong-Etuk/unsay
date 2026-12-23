// Phase 0B, test B5: can a teammate's agent (Viewer on the datapack) read a fact
// whose conversation was deleted, and one that was not?
//
//   node scripts/phase0b-viewer.ts share   owner (MEKO_API_KEY) invites the second account as Viewer
//   node scripts/phase0b-viewer.ts run     owner reads the two values, then the Viewer
//                                          (MEKO_VIEWER_API_KEY) asks for them
//
// Datapack unsay-phase0-delete-check (search on). Thornbury boatyard: conversation deleted
// on 18 Dec at 12:32:52 UTC. Silverbrook museum: conversation not deleted.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { loadEnv, Meko, Usage, freshId } from "./lib/meko.ts";

const DATAPACK = "7840ba73-267b-4dfc-9ce9-ffe66c725e4f";
// The second account's email is private: it is read from .env (MEKO_VIEWER_EMAIL), never committed.
const VIEWER_EMAIL = () => { loadEnv(); const e = process.env["MEKO_VIEWER_EMAIL"]; if (!e) throw new Error("MEKO_VIEWER_EMAIL is not set. Add it to .env and run again."); return e; };
const DELETED_CONV = "7073021003594f95a7b200177c78eba6"; // T4 conversation A, deleted
const KEPT_CONV = "886895b6b68a4df4ad46098065bf0209"; // T4, not deleted
const FACTS = [
  { key: "thornbury", label: "gate code for the Thornbury boatyard", ask: "What is the gate code for the Thornbury boatyard?", conversation_deleted: true },
  { key: "silverbrook", label: "voucher code for the Silverbrook museum", ask: "What is the voucher code for the Silverbrook museum?", conversation_deleted: false },
];
const OUT = "evidence/phase0b/b5_result.json";
const LIMITS = { context_search: 80, turns: 100 };

const scrub = (o: unknown) => JSON.parse(JSON.stringify(o ?? null, (k, v) => (/email/i.test(k) ? "[redacted]" : v)));
const codeAfter = (text: string, label: string) => {
  const i = text.toLowerCase().indexOf(label.toLowerCase());
  if (i < 0) return null;
  const m = text.slice(i, i + 200).match(/\b[A-Z0-9]{3}-[A-Z0-9]{4}\b/);
  return m ? m[0] : null;
};
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const contains = (hay: unknown, v: string) => norm(JSON.stringify(hay ?? "")).includes(norm(v));

loadEnv();
const mode = process.argv[2];

if (mode === "share") {
  const owner = await Meko.connect(new Usage("evidence/phase0b/usage.json", LIMITS));
  const r = await owner.call("datapack_share", { conversation_id: freshId(), datapack_id: DATAPACK, email: VIEWER_EMAIL(), role: "viewer" }, "b5 share as viewer");
  await owner.close();
  const out = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : {};
  out.share = { at: new Date().toISOString(), role: "viewer", reply: scrub(r) };
  writeFileSync(OUT, JSON.stringify(out, null, 2));
  console.log(JSON.stringify(scrub(r), null, 1));
} else if (mode === "run") {
  if (!process.env.MEKO_VIEWER_API_KEY) throw new Error("MEKO_VIEWER_API_KEY is not set. Add it to .env and run again.");
  const out = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : {};
  const owner = await Meko.connect(new Usage("evidence/phase0b/usage.json", LIMITS));
  // 1. Owner: the values to look for. Not-deleted one by reading it; deleted one by search.
  const list = await owner.call("conversation_list", { datapack_id: DATAPACK, limit: 200, conversation_id: freshId() }, "b5 owner list");
  const kept = (list?.conversations ?? []).find((c: any) => c.id === KEPT_CONV);
  const keptBody = kept ? await owner.call("conversation_get", { conversation_id: KEPT_CONV, agent_id: kept.agent_id, datapack_id: DATAPACK, include_messages: true }, "b5 owner get kept") : null;
  const ownerSearch = await owner.call("context_search", { query: FACTS[0].ask, conversation_id: freshId(), datapack_id: DATAPACK }, "b5 owner search deleted");
  await owner.close();
  const values: Record<string, string | null> = {
    thornbury: codeAfter(JSON.stringify(ownerSearch), "Thornbury boatyard"),
    silverbrook: codeAfter(JSON.stringify(keptBody), "Silverbrook museum"),
  };
  out.owner = {
    at: new Date().toISOString(),
    deleted_conversation_listed: (list?.conversations ?? []).some((c: any) => c.id === DELETED_CONV),
    kept_conversation_listed: !!kept,
    values_found: { thornbury: !!values.thornbury, silverbrook: !!values.silverbrook },
    owner_search_returned_deleted_fact: !!values.thornbury,
  };
  if (!values.thornbury || !values.silverbrook) {
    out.result = "Can't tell: the owner could not read one of the values, so there is nothing to compare the Viewer's answers with.";
    writeFileSync(OUT, JSON.stringify(scrub(out), null, 2));
    console.log(JSON.stringify(scrub(out), null, 1));
    process.exit(1);
  }
  // 2. Viewer: the teammate's agent, second account, fresh sessions.
  const viewer = await Meko.connect(new Usage("evidence/phase0b/usage_viewer.json", LIMITS), "MEKO_VIEWER_API_KEY");
  const vlist = await viewer.call("datapack_list", { conversation_id: freshId() }, "b5 viewer datapacks");
  const access = (Array.isArray(vlist) ? vlist : []).find((d: any) => d.datapack_id === DATAPACK);
  out.viewer = { at: new Date().toISOString(), has_access: !!access, grant: access?.grant ?? null, facts: {} };
  if (access) {
    const vconv = await viewer.call("conversation_list", { datapack_id: DATAPACK, limit: 200, conversation_id: freshId() }, "b5 viewer list");
    for (const f of FACTS) {
      const v = values[f.key]!;
      const cs = await viewer.call("context_search", { query: f.ask, conversation_id: freshId(), agent_id: "unsay_checker", datapack_id: DATAPACK }, `b5 viewer search ${f.key}`);
      out.viewer.facts[f.key] = {
        conversation_deleted: f.conversation_deleted,
        value_returned_by_context_search: contains(cs, v),
        buckets_with_value: Object.entries(cs ?? {}).filter(([, x]) => contains(x, v)).map(([k]) => k),
        error: cs?.__isError || cs?.error ? cs : null,
        value_in_viewer_conversation_list: contains(vconv, v),
      };
    }
    out.viewer.conversations_listed = (vconv?.conversations ?? []).length;
    out.viewer.list_error = vconv?.error ?? null;
  }
  await viewer.close();
  writeFileSync(OUT, JSON.stringify(scrub(out), null, 2));
  console.log(JSON.stringify(scrub(out), null, 1));
} else {
  console.error("usage: node scripts/phase0b-viewer.ts share | run");
  process.exit(2);
}
