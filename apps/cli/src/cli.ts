// The Unsay command line (BUILD_PROMPT 5.5). Same core code as the web app.
//   unsay scan   --datapack <name|id> --about "<what it is about>"   (never deletes)
//   unsay remove --datapack <name|id> --about "..." [--yes] [--resume <job id>]
//   unsay move   --datapack <name|id> --about "..."                  (asks for the old name)
//   unsay check  --datapack <name|id> --about "..." [--json]
//   unsay verify <receipt.json>... [--key <public key file>]
//   unsay ui
// The exact words are read from a hidden prompt, or from standard input when it is not a
// terminal; never from an argument, because arguments are kept in shell history. They are
// never printed, logged or saved: previews hide them, and the guard blocks any outgoing call
// that contains them.
import { randomBytes } from "node:crypto";
import type { KeyObject } from "node:crypto";
import {
  Matcher, WordsTooShort, looksLikeSecret, find, chooseRoute, probeQuestions, probeIndex, quickRoute, prepareMove, finishMove,
  check, checkerHelpers, buildReceipt, signReceipt, JobRunner, MOVE_WARNINGS, DeleteRefused, placeOf, planFor, RESULT_WORDS,
} from "@unsay/core";
import type {
  MekoReader, MekoWriter, MekoTransport, WordsGuard, UsageMeter, Clock, JobStore, Inventory, RouteDecision, CheckReport, StoreName,
  CopyOutcome, SignedReceipt,
} from "@unsay/core";

export type Clients = {
  t: MekoTransport; r: MekoReader; w: MekoWriter; guard: WordsGuard; meter: UsageMeter; clock: Clock;
  /** Adds this run's Meko calls to the hackathon account's one tally, when it is that account. */
  countCalls?: (calls: Record<string, number>) => Promise<void>;
};

export type IO = {
  out(line: string): void;
  err(line: string): void;
  /** Reads the exact words without echoing them. */
  readWords(prompt: string): Promise<string>;
  /** Asks a question and returns the typed answer. */
  ask(question: string): Promise<string>;
};

export type Deps = {
  connect(): Promise<Clients>;
  store: JobStore;
  signingKey(): { key: KeyObject; verifyHint: string };
  saveReceipt(jobId: string, receipt: SignedReceipt): string;
  movesAllowed: boolean;
  verify(files: string[], keyFile: string | null): number;
  ui(): number;
};

const HELP = `Unsay: take back what your agents remember. Run from the cloned repo folder.

  npm run unsay -- scan   --datapack <name or id> --about "<what it is about>"
  npm run unsay -- remove --datapack <name or id> --about "<...>" [--yes] [--resume <job id>]
  npm run unsay -- move   --datapack <name or id> --about "<...>"
  npm run unsay -- check  --datapack <name or id> --about "<...>" [--json]
  npm run unsay -- verify <receipt.json>... [--key <public key file>]
  npm run unsay -- ui

You will be asked for the exact words to take back. They are never shown, saved or sent.
Your Meko API key is read from the .env file in the repo folder (MEKO_API_KEY=...), or asked
for in a hidden prompt. Never put it on the command line.
"scan" only reads. "remove" asks before it removes anything, unless you pass --yes.`;

type Args = { cmd: string; flags: Record<string, string | true>; rest: string[] };

export function parseArgs(argv: string[]): Args {
  const [cmd = "help", ...more] = argv;
  const flags: Record<string, string | true> = {};
  const rest: string[] = [];
  for (let i = 0; i < more.length; i++) {
    const a = more[i]!;
    if (a.startsWith("--")) {
      const name = a.slice(2);
      const next = more[i + 1];
      if (["yes", "json", "help"].includes(name) || next === undefined || next.startsWith("--")) flags[name] = true;
      else { flags[name] = next; i++; }
    } else rest.push(a);
  }
  return { cmd, flags, rest };
}

class UserError extends Error {}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const now = () => new Date().toISOString();

async function words(io: IO, label: string): Promise<{ words: string; matcher: Matcher }> {
  const w = (await io.readWords("The exact words to take back (hidden): ")).trim();
  let matcher: Matcher;
  try { matcher = new Matcher(w); } catch (e) {
    if (e instanceof WordsTooShort) throw new UserError("The exact words must be at least 4 characters.");
    throw e;
  }
  if (matcher.test(label)) throw new UserError(`"--about" contains the exact words. Describe it instead, for example "side door code".`);
  if (looksLikeSecret(w)) io.out("This looks like a password or key. Removing it from Meko does not make it safe again: change it where it is used too.");
  return { words: w, matcher };
}

type Ctx = { c: Clients; dp: { id: string; name: string; grant: string }; myUserId: string | null; owned: number; label: string; matcher: Matcher };

async function open(deps: Deps, io: IO, flags: Args["flags"]): Promise<Ctx> {
  const want = flags["datapack"];
  const label = flags["about"];
  if (typeof want !== "string" || typeof label !== "string" || !label.trim()) {
    throw new UserError('Give --datapack <name or id> and --about "<what it is about>".');
  }
  const { words: w, matcher } = await words(io, label);
  const c = await deps.connect();
  c.guard.arm(w);
  const list = await c.r.datapackList();
  if (!list.ok) throw new UserError(`Meko answered: ${list.error.code}`);
  const rows = list.value.map((d) => ({ id: d.datapack_id, name: d.datapack_name, grant: String((d as Record<string, unknown>)["grant"] ?? ""), owner: String((d as Record<string, unknown>)["user_id"] ?? "") }));
  const dp = rows.find((d) => d.id === want) ?? rows.find((d) => d.name === want);
  if (!dp) throw new UserError(`No datapack called "${want}" in your list. Yours: ${rows.map((d) => d.name).join(", ")}.`);
  const owned = rows.filter((d) => d.grant === "owner");
  return { c, dp, myUserId: owned[0]?.owner ?? null, owned: owned.length, label: label.trim(), matcher };
}

async function look(ctx: Ctx): Promise<{ inv: Inventory; route: RouteDecision }> {
  const { c, dp, matcher, label } = ctx;
  const inv = await find(c.r, { datapackId: dp.id, label, matcher, ...(ctx.myUserId ? { myUserId: ctx.myUserId } : {}) });
  const qs = probeQuestions(inv.conversations, matcher);
  const probeHits = inv.conversations.length ? await probeIndex(c.r, dp.id, qs) : 0;
  const route = chooseRoute({ optOut: inv.optOut, conversations: inv.conversations.length, labelSearchHits: inv.searchHitConversations.length, probeQuestions: qs.length, probeHits });
  return { inv, route };
}

function showInventory(io: IO, ctx: Ctx, inv: Inventory, route: RouteDecision) {
  io.out(`Datapack: ${ctx.dp.name}${ctx.dp.grant === "owner" ? "" : ` (shared with you as ${ctx.dp.grant || "a member"})`}`);
  io.out(`Found ${plural(inv.copies.length, "copy", "copies")}.`);
  for (const [i, cp] of inv.copies.entries()) {
    io.out(`  ${i + 1}. ${placeOf(cp, inv)}${cp.date ? `, ${cp.date.slice(0, 10)}` : ""}`);
    io.out(`     ${cp.preview}`);
    io.out(`     Plan: ${planFor(cp, route, inv)}`);
  }
  const cantTell = inv.stores.filter((s) => s.status === "cant_tell").map((s) => s.store);
  if (cantTell.length) io.out(`Could not read everything in: ${cantTell.join(", ")}. Treat those as "Can't tell".`);
  if (inv.tooMany) io.out("This datapack is too large to list fully. Results may be incomplete.");
  io.out(`Route: ${route.route === "move" ? "move to a fresh datapack" : "clean in place"}. ${route.reason}`);
}

/**
 * A summary that is safe to paste to someone else: counts and statuses only. No words, no
 * previews, no datapack or conversation names, no IDs, no label, no keys.
 */
export function scanSummary(inv: Inventory, route: RouteDecision, meter: UsageMeter): string[] {
  const per = new Map<string, number>();
  for (const c of inv.copies) per.set(c.store, (per.get(c.store) ?? 0) + 1);
  const stores = inv.stores.map((s) => `${s.store} ${s.status}${s.total !== null ? ` (${s.read} of ${s.total})` : ` (${s.read} read)`}`);
  return [
    "---- Unsay scan summary (safe to paste: counts only, no words, names, IDs or keys) ----",
    `copies found: ${inv.copies.length}${per.size ? ` (${[...per].map(([k, v]) => `${k} ${v}`).join(", ")})` : ""}`,
    `stores: ${stores.join("; ")}`,
    `conversation search: ${inv.optOut === true ? "off" : inv.optOut === false ? "on" : "unknown"}; conversations: ${inv.conversations.length}${inv.tooMany ? "; too large to list fully" : ""}`,
    `route: ${route.route === "move" ? "move" : "clean in place"}`,
    `Meko calls: ${meter.searches} searches, ${meter.turns} turns`,
    "---- end of summary ----",
  ];
}

function showReport(io: IO, report: CheckReport) {
  io.out("Checker, from fresh sessions:");
  for (const s of report.stores) io.out(`  ${s.store}: ${RESULT_WORDS[s.result]}${s.control.found ? "" : " (its control did not come back, so Gone can't be shown)"}`);
  io.out(`Result: ${RESULT_WORDS[report.overall]}.`);
}

const alsoCheck = (inv: Inventory): StoreName[] => {
  const s = new Set<StoreName>();
  for (const c of inv.copies) if (c.store === "promoted" || c.store === "knowledge_base") s.add(c.store);
  return [...s];
};

async function runCheck(ctx: Ctx, datapackId: string, inv: Inventory | null): Promise<CheckReport> {
  return check(ctx.c.r, {
    datapackId, label: ctx.label, matcher: ctx.matcher, ...(ctx.myUserId ? { myUserId: ctx.myUserId } : {}),
    ...(inv ? { alsoCheck: alsoCheck(inv) } : {}), helpers: checkerHelpers(ctx.c.w, ctx.c.clock),
  });
}

function receipt(deps: Deps, io: IO, x: { jobId: string; route: "clean_in_place" | "move"; startedAt: string; datapackId: string; oldDatapackId?: string; inv: Inventory; outcomes: CopyOutcome[]; report: CheckReport; oldRefused?: boolean | null }) {
  const counts: Record<string, number> = {};
  for (const c of x.inv.copies) counts[c.store] = (counts[c.store] ?? 0) + 1;
  const r = buildReceipt({
    jobId: x.jobId, route: x.route, startedAt: x.startedAt, endedAt: now(), datapackId: x.datapackId, oldDatapackId: x.oldDatapackId ?? null,
    countsBefore: counts, actions: x.outcomes.map((o) => ({ key: o.key, store: o.store, tool: o.action, result: o.outcome, at: now() })),
    report: x.report, oldDatapackRefused: x.oldRefused ?? null,
  });
  const { key, verifyHint } = deps.signingKey();
  const path = deps.saveReceipt(x.jobId, signReceipt(r, key));
  io.out(`Signed receipt: ${path}`);
  io.out(`Check it: ${verifyHint.replace("<file>", path)}`);
}

async function cmdScan(deps: Deps, io: IO, a: Args): Promise<number> {
  const ctx = await open(deps, io, a.flags);
  try {
    const { inv, route } = await look(ctx);
    showInventory(io, ctx, inv, route);
    io.out("Nothing was removed. To remove these copies: npm run unsay -- remove, with the same --datapack and --about.");
    io.out("");
    for (const line of scanSummary(inv, route, ctx.c.meter)) io.out(line);
    return 0;
  } finally { await close(ctx); }
}

async function cmdRemove(deps: Deps, io: IO, a: Args): Promise<number> {
  const ctx = await open(deps, io, a.flags);
  try {
    if (ctx.dp.grant !== "owner") throw new UserError("Only the owner can remove copies from this datapack. Use npm run unsay -- check to see what can still be found.");
    const resume = typeof a.flags["resume"] === "string" ? deps.store.load(a.flags["resume"]) : null;
    if (a.flags["resume"] && !resume) throw new UserError(`No job ${String(a.flags["resume"])} to resume.`);
    if (resume && resume.finishedAt) throw new UserError("That job already finished.");
    const { inv, route } = await look(ctx);
    showInventory(io, ctx, inv, route);
    if (route.route === "move") { io.out("This needs a move, not a clean in place. Run: npm run unsay -- move, with the same --datapack and --about."); return 2; }
    if (!inv.copies.length && !resume) { io.out("Nothing to remove."); return 0; }
    const approved = resume ? resume.approved : inv.copies.map((c) => c.key);
    if (!resume && a.flags["yes"] !== true) {
      const yes = (await io.ask(`Remove ${plural(approved.length, "copy", "copies")}? Type yes to go ahead: `)).trim().toLowerCase();
      if (yes !== "yes") { io.out("Nothing was removed."); return 1; }
    }
    const jobId = resume?.id ?? randomBytes(12).toString("base64url");
    const startedAt = resume?.createdAt ?? now();
    io.out(`Job ${jobId}${resume ? " (resumed)" : ""}. If this stops, run the same command with --resume ${jobId}.`);
    const runner = JobRunner.open(deps.store, { id: jobId, kind: "quick", datapackId: ctx.dp.id, approved }, ctx.c.clock);
    const outcomes = await quickRoute(ctx.c.w, runner, inv, ctx.matcher, { seedFor: () => undefined });
    for (const o of outcomes) io.out(`  ${o.key.split(":")[0]}: ${o.outcome.replaceAll("_", " ")}`);
    const report = await runCheck(ctx, ctx.dp.id, inv);
    runner.finish();
    showReport(io, report);
    receipt(deps, io, { jobId, route: "clean_in_place", startedAt, datapackId: ctx.dp.id, inv, outcomes, report });
    return report.overall === "gone" ? 0 : 2;
  } finally { await close(ctx); }
}

async function cmdMove(deps: Deps, io: IO, a: Args): Promise<number> {
  if (!deps.movesAllowed) throw new UserError("Moves are switched off for now (set UNSAY_ALLOW_MOVES=1 to allow them).");
  const ctx = await open(deps, io, a.flags);
  try {
    const { inv, route } = await look(ctx);
    showInventory(io, ctx, inv, route);
    io.out("Before a move:");
    for (const w of MOVE_WARNINGS) io.out(`  - ${w}`);
    const yes = (await io.ask("Start the move? Type yes to go ahead: ")).trim().toLowerCase();
    if (yes !== "yes") { io.out("Nothing was changed."); return 1; }
    const jobId = randomBytes(12).toString("base64url");
    const startedAt = now();
    const runner = JobRunner.open(deps.store, { id: jobId, kind: "move", datapackId: ctx.dp.id, approved: inv.copies.map((c) => c.key) }, ctx.c.clock);
    const res = await prepareMove(ctx.c.w, runner, {
      inv, oldName: ctx.dp.name, newName: `${ctx.dp.name}-unsay-${startedAt.slice(0, 10)}`, myUserId: ctx.myUserId ?? "",
      isOwner: ctx.dp.grant === "owner", ownedDatapacks: ctx.owned, isDefault: ctx.dp.name === "meko_default_datapack",
    }, ctx.matcher);
    if (res.status !== "ready_to_check") {
      io.out(res.reason);
      if (res.status === "refused") for (const f of res.firstAid) io.out(`  - ${f}`);
      return 2;
    }
    io.out(`Copied ${res.copies.filter((x) => x.exact).length} of ${plural(res.copies.length, "memory", "memories")} word for word.`);
    const report = await runCheck(ctx, res.newDatapackId, inv);
    await runner.step("check_new", async () => ({ passed: report.passed, overall: report.overall }));
    showReport(io, report);
    if (!report.passed || !res.keptAllMatched) { io.out("The new datapack did not pass, so the old one is kept."); return 2; }
    const typed = (await io.ask(`To delete the old datapack, type its name (${ctx.dp.name}): `)).trim();
    try {
      const done = await finishMove(runner, ctx.c.t, ctx.c.guard, ctx.c.meter, ctx.c.r, typed);
      io.out(done.oldIdRefused ? "The old datapack is deleted: Meko now refuses its ID." : "Meko said deleted, but the old ID still answers. Check again later.");
      runner.finish();
      receipt(deps, io, { jobId, route: "move", startedAt, datapackId: done.newDatapackId, oldDatapackId: ctx.dp.id, inv, outcomes: [], report, oldRefused: done.oldIdRefused });
      return 0;
    } catch (e) {
      if (e instanceof DeleteRefused) throw new UserError(e.message);
      throw e;
    }
  } finally { await close(ctx); }
}

async function cmdCheck(deps: Deps, io: IO, a: Args): Promise<number> {
  const ctx = await open(deps, io, a.flags);
  try {
    const report = await runCheck(ctx, ctx.dp.id, null);
    if (a.flags["json"] === true) {
      const { questionTexts: _q, ...rest } = report;
      io.out(JSON.stringify({ datapack: ctx.dp.name, ...rest }, null, 2));
    } else showReport(io, report);
    return report.overall === "gone" ? 0 : 2;
  } finally { await close(ctx); }
}

async function close(ctx: Ctx) {
  ctx.c.guard.disarm();
  await ctx.c.countCalls?.({ ...ctx.c.meter.counts }).catch(() => undefined);
  await (ctx.c.t as MekoTransport & { close?: () => Promise<void> }).close?.().catch(() => undefined);
}

export async function main(argv: string[], io: IO, deps: Deps): Promise<number> {
  const a = parseArgs(argv);
  try {
    switch (a.cmd) {
      case "scan": return await cmdScan(deps, io, a);
      case "remove": return await cmdRemove(deps, io, a);
      case "move": return await cmdMove(deps, io, a);
      case "check": return await cmdCheck(deps, io, a);
      case "verify":
        if (!a.rest.length) throw new UserError("Give one or more receipt files, oldest first.");
        return deps.verify(a.rest, typeof a.flags["key"] === "string" ? a.flags["key"] : null);
      case "ui": return deps.ui();
      case "help": case "--help": case "-h": io.out(HELP); return 0;
      default: io.err(`Unknown command "${a.cmd}".`); io.out(HELP); return 1;
    }
  } catch (e) {
    if (e instanceof UserError) { io.err(e.message); return 1; }
    io.err(`Stopped: ${e instanceof Error ? e.message : "unexpected error"}`);
    return 1;
  }
}
