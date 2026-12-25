// Own-datapack jobs, run inside the web server. The exact words live only in this
// process's memory for the job and are dropped when it ends. The store (files or Postgres)
// holds only ids, counts, the approved list and masked previews, never the words. After a
// restart a job's page can still be read, but a job that had not finished needs a new scan,
// because the words are gone with the old process.
import { createHash, randomBytes } from "node:crypto";
import {
  Matcher, WordsTooShort, looksLikeSecret, find, chooseRoute, probeQuestions, probeIndex, quickRoute, prepareMove, finishMove,
  placeOf, planFor, check, checkerHelpers, buildReceipt, JobRunner, MOVE_WARNINGS, DeleteRefused,
} from "@unsay/core";
import type { Inventory, RouteDecision, CopyOutcome, CheckReport, MovePrepared, StoreName } from "@unsay/core";
import { clientsFor, whoAmI } from "./meko.ts";
import { PublicError, shown } from "./public-error.ts";
import { saveReceipt, signingKeyProblem } from "./receipts.ts";
import { store } from "./store/index.ts";
import { STEP2 } from "./demo.ts";
import type { Session } from "./session.ts";

export const MOVES_ALLOWED = () => process.env.UNSAY_ALLOW_MOVES === "1";

type Clients = Awaited<ReturnType<typeof clientsFor>>;

export type CopyView = {
  key: string; store: string; place: string; agent: string | null; date: string | null; preview: string;
  searchable: boolean; author: string; plan: string;
};

export type JobView = {
  id: string; datapackId: string; datapackName: string; label: string; createdAt: string;
  state: "scanned" | "running" | "checking" | "awaiting_delete" | "done" | "failed" | "stopped";
  secretWarning: boolean; tooMany: boolean; storesCantTell: string[];
  copies: CopyView[]; route: RouteDecision; moveWarnings: string[]; movesAllowed: boolean; isOwner: boolean;
  events: { at: string; text: string }[];
  outcomes: CopyOutcome[];
  move?: MovePrepared;
  report?: Omit<CheckReport, "questionTexts">;
  receiptId?: string;
  error?: string;
};

type Job = JobView & {
  sessionId: string;
  // Memory only:
  matcher?: Matcher;
  clients?: Clients;
  inv?: Inventory;
  myUserId?: string;
  ownedDatapacks?: number;
  startedAt?: string;
  /** The visitor is the hackathon account (owns the live demo's datapack): its calls go into the one tally. */
  hackathon?: boolean;
  counted?: Record<string, number>;
};

const g = globalThis as unknown as { __unsayJobs?: Map<string, Job> };
const jobs: Map<string, Job> = (g.__unsayJobs ??= new Map<string, Job>());
const now = () => new Date().toISOString();
const sessionHash = (id: string) => createHash("sha256").update(`unsay-session:${id}`).digest("hex");
/** Adds the calls made since the last count to the one tally, when the visitor is the hackathon account. */
function countCalls(j: Job) {
  if (!j.hackathon || !j.clients) return;
  const now = { ...j.clients.meter.counts }, before = j.counted ?? {};
  const delta = Object.fromEntries(Object.entries(now).map(([k, v]) => [k, v - (before[k] ?? 0)]).filter(([, v]) => (v as number) > 0));
  j.counted = now;
  if (Object.keys(delta).length) void store().then((s) => s.addUsage(delta, "site-job")).catch(() => undefined);
}
/** Saves the job's page (no words) so it can still be read after a restart, and counts its calls so far. */
const persist = (j: Job) => {
  countCalls(j);
  void store().then((s) => s.saveJobPage(j.id, sessionHash(j.sessionId), view(j))).catch(() => undefined);
};
const note = (j: Job, text: string) => { j.events.push({ at: now(), text }); persist(j); };

export function view(j: Job): JobView {
  const { sessionId: _s, matcher: _m, clients: _c, inv: _i, myUserId: _u, ownedDatapacks: _o, startedAt: _st, hackathon: _h, counted: _n, ...v } = j;
  return v;
}

export async function getJob(id: string, session: Session): Promise<Job | null> {
  const j = jobs.get(id);
  if (j) return j.sessionId === session.id ? j : null;
  // Not in this process (a restart, or another server): the stored page, read-only.
  if (!/^[A-Za-z0-9_-]{16}$/.test(id)) return null;
  const saved = await (await store()).loadJobPage(id);
  if (!saved || saved.sessionHash !== sessionHash(session.id)) return null;
  const page = saved.page as JobView;
  const unfinished = ["scanned", "running", "checking", "awaiting_delete"].includes(page.state);
  return { ...page, sessionId: session.id, ...(unfinished ? { state: "stopped" as const, error: "The server restarted, so this job stopped. Its steps so far are recorded; scan again to finish." } : {}) };
}

export async function startScan(session: Session, datapackId: string, label: string, words: string): Promise<JobView> {
  let matcher: Matcher;
  try { matcher = new Matcher(words); } catch (e) {
    if (e instanceof WordsTooShort) throw new PublicError("The exact words must be at least 4 characters.");
    throw e;
  }
  if (matcher.test(label)) throw new PublicError("\"What is it about?\" contains the exact words. Describe it instead, for example \"side door code\".");
  const clients = await clientsFor(session);
  clients.guard.arm(words);
  const me = await whoAmI(clients.r);
  if ("error" in me) throw new PublicError(`Meko answered: ${me.error}`);
  const dp = me.datapacks.find((d) => d.id === datapackId);
  if (!dp) throw new PublicError("That datapack is not in your list.");

  const inv = await find(clients.r, { datapackId, label, matcher, ...(me.userId ? { myUserId: me.userId } : {}) });
  const qs = probeQuestions(inv.conversations, matcher);
  const probeHits = inv.conversations.length ? await probeIndex(clients.r, datapackId, qs) : 0;
  const route = chooseRoute({
    optOut: inv.optOut, conversations: inv.conversations.length, labelSearchHits: inv.searchHitConversations.length,
    probeQuestions: qs.length, probeHits,
  });
  const id = randomBytes(12).toString("base64url");
  const j: Job = {
    id, sessionId: session.id, datapackId, datapackName: dp.name, label, createdAt: now(), state: "scanned",
    secretWarning: looksLikeSecret(words), tooMany: inv.tooMany,
    storesCantTell: inv.stores.filter((s) => s.status === "cant_tell").map((s) => s.store),
    copies: inv.copies.map((c) => ({
      key: c.key, store: c.store, place: placeOf(c, inv), agent: c.agentId ?? null, date: c.date ?? null, preview: c.preview,
      searchable: c.searchable, author: c.author, plan: planFor(c, route, inv),
    })),
    route, moveWarnings: MOVE_WARNINGS, movesAllowed: MOVES_ALLOWED(), isOwner: dp.grant === "owner",
    events: [], outcomes: [], matcher, clients, inv, ...(me.userId ? { myUserId: me.userId } : {}),
    ownedDatapacks: me.datapacks.filter((d) => d.grant === "owner").length,
    hackathon: me.datapacks.some((d) => d.id === STEP2.liveId && d.grant === "owner"),
  };
  note(j, `Found ${inv.copies.length} cop${inv.copies.length === 1 ? "y" : "ies"}. ${route.reason}`);
  jobs.set(id, j);
  // Forget the words if nothing happens within 30 minutes.
  setTimeout(() => { if (j.state === "scanned") forget(j); }, 30 * 60_000).unref?.();
  return view(j);
}

function forget(j: Job) {
  countCalls(j);
  j.clients?.guard.disarm();
  void j.clients?.t.close().catch(() => undefined);
  delete j.matcher;
  delete j.clients;
  delete j.inv;
}

const alsoCheck = (inv: Inventory): StoreName[] => {
  const s = new Set<StoreName>();
  for (const c of inv.copies) if (c.store === "promoted" || c.store === "knowledge_base") s.add(c.store);
  return [...s];
};

/** Starts the approved job in the background. */
export async function approve(j: Job, keys: string[]): Promise<void> {
  if (j.state !== "scanned") throw new PublicError("This job has already started.");
  if (!j.matcher || !j.clients || !j.inv) throw new PublicError("This job expired. Please scan again.");
  const known = new Set(j.copies.map((c) => c.key));
  const approved = keys.filter((k) => known.has(k));
  if (approved.length !== keys.length) throw new PublicError("Only copies the Finder listed for this job can be approved.");
  if (j.route.route === "move" && !MOVES_ALLOWED()) throw new PublicError("Moves are switched off on this server for now.");
  // Nothing is removed unless its receipt can be signed.
  const keyProblem = signingKeyProblem();
  if (keyProblem) throw new PublicError(keyProblem);
  j.state = "running";
  j.startedAt = now();
  const st = await store();
  const runner = JobRunner.open(st.jobs, { id: j.id, kind: j.route.route === "move" ? "move" : "quick", datapackId: j.datapackId, approved }, j.clients!.clock);
  void (j.route.route === "move" ? runMove(j, runner) : runQuick(j, runner)).catch((e) => {
    j.state = "failed";
    j.error = shown(e, "The job stopped on our side. Its steps so far are recorded; nothing more was changed.", `job ${j.id}`);
    note(j, `Stopped: ${j.error}`);
    forget(j);
  });
  persist(j);
}

async function runCheck(j: Job, datapackId: string): Promise<CheckReport> {
  const { r, w } = j.clients!;
  j.state = "checking";
  note(j, "The Checker is trying to get it back, from fresh sessions.");
  return check(r, {
    datapackId, label: j.label, matcher: j.matcher!, ...(j.myUserId ? { myUserId: j.myUserId } : {}),
    alsoCheck: alsoCheck(j.inv!), helpers: checkerHelpers(w, j.clients!.clock),
  });
}

async function finish(j: Job, report: CheckReport, extra: { route: "clean_in_place" | "move"; datapackId: string; oldDatapackId?: string; oldRefused?: boolean | null }) {
  const counts: Record<string, number> = {};
  for (const c of j.inv!.copies) counts[c.store] = (counts[c.store] ?? 0) + 1;
  const { questionTexts: _q, ...rep } = report;
  j.report = rep;
  const saved = await saveReceipt(buildReceipt({
    jobId: j.id, route: extra.route, startedAt: j.startedAt ?? j.createdAt, endedAt: now(), datapackId: extra.datapackId,
    oldDatapackId: extra.oldDatapackId ?? null, countsBefore: counts,
    actions: j.outcomes.map((o) => ({ key: o.key, store: o.store, tool: o.action, result: o.outcome, at: now(), error: o.error })),
    report, oldDatapackRefused: extra.oldRefused ?? null,
  }));
  j.receiptId = saved.id;
  j.state = "done";
  note(j, `Result: ${saved.receipt.result}.`);
  forget(j);
}

async function runQuick(j: Job, runner: JobRunner) {
  const { w } = j.clients!;
  note(j, "Removing the approved copies.");
  j.outcomes = await quickRoute(w, runner, j.inv!, j.matcher!, { seedFor: () => undefined });
  note(j, `Done with ${j.outcomes.length} action${j.outcomes.length === 1 ? "" : "s"}.`);
  const report = await runCheck(j, j.datapackId);
  runner.finish();
  await runner.store.flush?.();
  await finish(j, report, { route: "clean_in_place", datapackId: j.datapackId });
}

async function runMove(j: Job, runner: JobRunner) {
  const { w } = j.clients!;
  note(j, "Creating a fresh datapack with conversation search off.");
  const res = await prepareMove(w, runner, {
    inv: j.inv!, oldName: j.datapackName, newName: `${j.datapackName}-unsay-${new Date().toISOString().slice(0, 10)}`,
    myUserId: j.myUserId ?? "", isOwner: j.isOwner, ownedDatapacks: j.ownedDatapacks ?? 0, isDefault: j.datapackName === "meko_default_datapack",
  }, j.matcher!);
  j.move = res;
  if (res.status !== "ready_to_check") {
    j.state = "stopped";
    note(j, res.reason);
    forget(j);
    return;
  }
  note(j, `Copied ${res.copies.filter((c) => c.exact).length} of ${res.copies.length} memories exactly.`);
  const report = await runCheck(j, res.newDatapackId);
  await runner.step("check_new", async () => ({ passed: report.passed, overall: report.overall }));
  const { questionTexts: _q, ...rep } = report;
  j.report = rep;
  j.state = "awaiting_delete";
  note(j, report.passed && res.keptAllMatched ? "The new datapack passed its check. Type the old datapack's name to delete it." : "The new datapack did not pass, so the old one will not be deleted.");
  (j as Job & { runner?: JobRunner; pendingReport?: CheckReport }).runner = runner;
  (j as Job & { pendingReport?: CheckReport }).pendingReport = report;
}

export async function deleteOld(j: Job, typedName: string): Promise<void> {
  const x = j as Job & { runner?: JobRunner; pendingReport?: CheckReport };
  if (j.state !== "awaiting_delete" || !x.runner || !x.pendingReport || !j.clients || j.move?.status !== "ready_to_check") throw new PublicError("Nothing is waiting to be deleted.");
  const { t, guard, meter, r } = j.clients;
  try {
    const done = await finishMove(x.runner, t, guard, meter, r, typedName);
    note(j, done.oldIdRefused ? "The old datapack is deleted: Meko now refuses its ID." : "Meko said deleted, but the old ID still answers. We will keep checking.");
    x.runner.finish();
    await x.runner.store.flush?.();
    await finish(j, x.pendingReport, { route: "move", datapackId: done.newDatapackId, oldDatapackId: j.datapackId, oldRefused: done.oldIdRefused });
  } catch (e) {
    if (e instanceof DeleteRefused) throw new PublicError(e.message);
    throw e;
  }
}
