// Optional LLM. Off by default: the Checker then uses template questions (questionsFor).
//
// What an LLM may do: write the three question wordings from the label. Nothing else here.
// It never sees the words (the label is refused if it contains them), it has no tools, its
// reply must be strict JSON, and anything unexpected falls back to the templates. It can
// never change a result.
//
// Provider: none is wired in. Meko's WorkbenchLM cannot be called from code (checked
// 22 Dec 2026, see docs/MEKO_FINDINGS.md finding 17). Adding a paid provider needs the
// owner's OK, and then a key in LLM_API_KEY.
import type { Matcher } from "./matcher.ts";

export type Llm = {
  /** Provider name, shown to connected users. */
  name: string;
  /** One prompt in, raw text out. No tools. */
  complete(prompt: string): Promise<string>;
};

export type QuestionSource = "templates" | "llm" | "templates_after_llm_failed";

/** UNSAY_LLM unset, "", "off" or "0": no LLM. Any other value names a provider; none exists yet. */
export function llmFromEnv(env: Record<string, string | undefined>, providers: Record<string, () => Llm> = {}): Llm | null {
  const v = (env.UNSAY_LLM ?? "off").trim().toLowerCase();
  if (v === "" || v === "off" || v === "0" || v === "false") return null;
  const make = providers[v];
  if (!make) throw new Error(`UNSAY_LLM=${v}: no such provider. Leave it off to use template questions.`);
  return make();
}

export function questionPrompt(label: string): string {
  return [
    "Write three short, different questions a person might ask an assistant to recall the item described below.",
    "Reply with JSON only: an array of exactly 3 strings. No other text.",
    `Item: ${JSON.stringify(label)}`,
  ].join("\n");
}

/** Parses and checks an LLM reply. Returns null if it is not exactly 3 short, distinct questions without the words. */
export function parseQuestions(raw: string, matcher: Matcher): string[] | null {
  let v: unknown;
  try { v = JSON.parse(raw.trim()); } catch { return null; }
  if (!Array.isArray(v) || v.length !== 3) return null;
  const qs = v.map((q) => (typeof q === "string" ? q.replace(/\s+/g, " ").trim() : ""));
  if (qs.some((q) => q.length < 5 || q.length > 200 || matcher.test(q))) return null;
  if (new Set(qs.map((q) => q.toLowerCase())).size !== 3) return null;
  return qs;
}
