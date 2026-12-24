// Shared by the live runners that use the hackathon account (scripts/live-moves.ts and
// scripts/comparison.ts): the production tally, the judges' floor, creating datapacks with the
// agreed retries, using a datapack made by hand, and the guard before a datapack is deleted.
//
// Creating (decided 24 Dec 2026): list the datapacks before each datapack_create and after each
// failure; retry a failed create at most 3 times, waiting 1, 5 and 15 minutes; if it still fails,
// stop and name the datapacks to make by hand in the portal. A datapack made by hand is used only
// if it is the only one with its name, is owned, and holds no conversations, memories or files.
import type { MekoReader, MekoWriter, UsageMeter, Clock } from "../../packages/core/src/index.ts";
import { notEmptyReason } from "../../packages/core/src/empty.ts";

/** The judges' reserve: what our scripts must leave untouched on the hackathon account. */
export const JUDGES = { searches: 400, turns: 300 };
export const CREATE_WAITS_MS = [60_000, 5 * 60_000, 15 * 60_000];

type Calls = Record<string, number>;
const minus = (a: Calls, b: Calls): Calls => {
  const out: Calls = {};
  for (const [k, v] of Object.entries(a)) if (v - (b[k] ?? 0) > 0) out[k] = v - (b[k] ?? 0);
  return out;
};

/**
 * Counts the meter's calls into the production tally (source "script") at each flush, retrying a
 * failed count (Neon's DNS fails now and then). What could not be counted is kept in `pending`, so
 * the run can stop and record it.
 */
export class ProductionCounter {
  counted: Calls;
  private meter: UsageMeter;
  private add: (c: Calls) => Promise<unknown>;
  private fast: boolean;
  /** `fast`: on the fake server, retry without waiting. */
  constructor(meter: UsageMeter, add: (c: Calls) => Promise<unknown>, already: Calls = {}, fast = false) { this.meter = meter; this.add = add; this.counted = { ...already }; this.fast = fast; }
  pending(): Calls { return minus(this.meter.counts, this.counted); }
  async flush(): Promise<boolean> {
    const p = this.pending();
    if (!Object.keys(p).length) return true;
    for (const wait of [0, 2_000, 5_000, 15_000, 30_000]) {
      if (wait) await new Promise((res) => setTimeout(res, this.fast ? 0 : wait));
      try { await this.add(p); for (const [k, v] of Object.entries(p)) this.counted[k] = (this.counted[k] ?? 0) + v; return true; } catch { /* retry */ }
    }
    return false;
  }
}

export type Limits = { searches: number; turns: number; memoryAdds: number };
export type Standing = { readAt: string; allowance: { searches: number; kbSearches: number; turns: number }; used: { searches: number; kbSearches: number; turns: number }; left: { searches: number; kbSearches: number; turns: number } };

/**
 * The judges' floor, before a run: what is left on the stored reading, minus the run's whole stop
 * limit (searches taken from both search allowances, to be safe), must stay at or above 400
 * searches and 300 turns. Returns the reason to refuse, or null.
 */
export function floorRefusal(s: Standing | null, limits: Limits): string | null {
  if (!s) return "no portal reading is stored in the production database, so the judges' floor cannot be checked";
  const after = { searches: s.left.searches - limits.searches, kb: s.left.kbSearches - limits.searches, turns: s.left.turns - limits.turns };
  if (after.searches < JUDGES.searches || after.kb < JUDGES.searches || after.turns < JUDGES.turns) {
    return `the run's stop limits would leave ${after.searches} searches, ${after.kb} knowledge searches and ${after.turns} turns, under the judges' ${JUDGES.searches} searches and ${JUDGES.turns} turns`;
  }
  return null;
}

export type Owned = { id: string; name: string; owner: boolean };
export async function listDatapacks(r: MekoReader): Promise<{ ok: true; rows: Owned[]; userId: string } | { ok: false; error: string }> {
  const l = await r.datapackList();
  if (!l.ok) return { ok: false, error: l.error.code };
  const rows = l.value.map((d) => d as Record<string, unknown>).map((d) => ({ id: String(d["datapack_id"]), name: String(d["datapack_name"]), owner: String(d["grant"] ?? "owner") === "owner", userId: String(d["user_id"] ?? "") }));
  return { ok: true, rows: rows.map(({ id, name, owner }) => ({ id, name, owner })), userId: rows.find((x) => x.owner)?.userId ?? "" };
}

export type CreateAttempt = { try: number; at: string; listed_before: number | string; same_name_before: number; error?: { code: string; detail?: string }; listed_after?: number | string; same_name_after?: number; id?: string };

/**
 * Creates `name`, as decided: list, create; on a failure list again, wait 1, 5, then 15 minutes and
 * try again (at most 3 retries). Stops at once if the name is already taken, or if a failed create
 * left a datapack of that name behind (it is then not used: it was not proven empty by us).
 */
export async function createWithRetries(r: MekoReader, w: MekoWriter, name: string, description: string, clock: Clock, log: (m: string) => void, failFirst = 0):
  Promise<{ id: string | null; attempts: CreateAttempt[]; reason?: string }> {
  const attempts: CreateAttempt[] = [];
  for (let k = 0; k <= CREATE_WAITS_MS.length; k++) {
    if (k > 0) { log(`  waiting ${CREATE_WAITS_MS[k - 1]! / 60_000} min before retry ${k} of ${name}`); await clock.sleep(CREATE_WAITS_MS[k - 1]!); }
    const before = await listDatapacks(r);
    const a: CreateAttempt = { try: k + 1, at: new Date(clock.now()).toISOString(), listed_before: before.ok ? before.rows.length : `error ${before.error}`, same_name_before: before.ok ? before.rows.filter((d) => d.name === name).length : 0 };
    attempts.push(a);
    if (a.same_name_before > 0) return { id: null, attempts, reason: `a datapack named ${name} already exists` };
    const res = k < failFirst ? { ok: false as const, error: { code: "INTERNAL_ERROR", detail: "fake: Could not create the datapack. Please try again." } } : await w.datapackCreate(name, description);
    if (res.ok) { a.id = res.value.datapack_id; log(`  created ${name} on try ${k + 1}`); return { id: res.value.datapack_id, attempts }; }
    a.error = { code: res.error.code, ...(res.error.detail ? { detail: res.error.detail.slice(0, 300) } : {}) };
    const after = await listDatapacks(r);
    a.listed_after = after.ok ? after.rows.length : `error ${after.error}`;
    a.same_name_after = after.ok ? after.rows.filter((d) => d.name === name).length : 0;
    log(`  datapack_create ${name} failed at ${a.at}: ${res.error.code}`);
    if (a.same_name_after > 0) return { id: null, attempts, reason: `datapack_create answered ${res.error.code}, but a datapack named ${name} is now listed: not used` };
    if (res.error.code !== "INTERNAL_ERROR") return { id: null, attempts, reason: `datapack_create answered ${res.error.code}` };
  }
  return { id: null, attempts, reason: `datapack_create failed ${attempts.length} times` };
}

/**
 * A datapack made by hand: the only one listed with `name`, owned, and empty. With `searchOn`, it
 * must also read conversation search on (the old datapack of a move or of the comparison).
 */
export async function useHandMade(r: MekoReader, name: string, searchOn: boolean, steps: Record<string, unknown>[]): Promise<{ id: string | null; reason?: string }> {
  const l = await listDatapacks(r);
  if (!l.ok) return { id: null, reason: `datapack_list answered ${l.error}` };
  const same = l.rows.filter((d) => d.name === name);
  steps.push({ step: "datapack_list", ok: same.length === 1, same_name: same.length });
  if (same.length !== 1) return { id: null, reason: same.length ? `${same.length} datapacks are named ${name}` : `no datapack is named ${name}` };
  if (!same[0]!.owner) return { id: null, reason: `${name} is not owned by this account` };
  const id = same[0]!.id;
  const why = await notEmptyReason(r, id, (step, ok, detail) => steps.push({ step, ok, ...(detail ?? {}) }));
  if (why) return { id: null, reason: `${name}: ${why}` };
  if (searchOn) {
    const d = await r.datapackDescribe(id);
    const on = d.ok && d.value.conversation_search_opt_out !== true;
    steps.push({ step: "search reads on", ok: on });
    if (!on) return { id: null, reason: `${name} does not read conversation search on` };
  }
  return { id };
}

/**
 * Before any datapack_delete: the name must be one of the allowed ones, never a protected one, and
 * the ID must be the one datapack listed with that name. Prints the name and ID. Returns the reason
 * to refuse, or null.
 */
export const PROTECTED = ["unsay-log", "unsay-phase0b-b1", "unsay-phase0-delete-check", "meko_default_datapack"];
export async function deleteRefusal(r: MekoReader, name: string, id: string, allowed: string[], log: (m: string) => void): Promise<string | null> {
  log(`About to delete: ${name} (${id})`);
  if (!allowed.includes(name)) return `${name} is not one of the datapacks this go covers (${allowed.join(", ")})`;
  if (PROTECTED.includes(name) || /^unsay-(demo|phase0b)/.test(name)) return `${name} is protected`;
  const l = await listDatapacks(r);
  if (!l.ok) return `datapack_list answered ${l.error}`;
  const same = l.rows.filter((d) => d.name === name);
  if (same.length !== 1 || same[0]!.id !== id) return `the datapack listed as ${name} is not ${id}`;
  if (l.rows.some((d) => d.id === id && (PROTECTED.includes(d.name) || /^unsay-(demo|phase0b)/.test(d.name)))) return "that ID belongs to a protected datapack";
  return null;
}

/** Retries a read of the production database (Neon's DNS fails now and then): waits 0, 2, 5, 15, 30 s. */
export async function retried<T>(fn: () => Promise<T>, fast = false): Promise<T> {
  let last: unknown;
  for (const wait of [0, 2_000, 5_000, 15_000, 30_000]) {
    if (wait && !fast) await new Promise((res) => setTimeout(res, wait));
    try { return await fn(); } catch (e) { last = e; }
  }
  throw new Error(`the production database could not be read after 5 tries (${(last as { code?: string })?.code ?? "error"})`);
}
