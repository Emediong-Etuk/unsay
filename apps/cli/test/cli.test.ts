// The command line against the fake Meko server: same core code, no live calls.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createPublicKey } from "node:crypto";
import { MemoryJobStore, newKeyPair, verifyReceipt, publicKeyFile, MekoReader, MekoWriter, WordsGuard, UsageMeter } from "@unsay/core";
import type { SignedReceipt, JobStore, JobState } from "@unsay/core";
import { world, datapack, val, VALUE, LABEL, WRITER } from "../../../packages/core/test/helpers.ts";
import type { MekoWriter as W } from "@unsay/core";

/** A fact saved in a conversation with a real title, as agents write them. */
async function plant(w: W, dp: string, seed: string) {
  const conv = val(await w.conversationCreate(dp, WRITER, "Notes from the Kestrel Road depot visit")).id;
  val(await w.addMessage(dp, conv, WRITER, seed, `Note for the team: the ${LABEL} is ${VALUE}.`, `Noted. The ${LABEL} is ${VALUE}.`));
  return conv;
}
/** Meko's contents, without the fake's own log of searches made. */
const contents = (fake: { dump(): string }) => JSON.stringify(JSON.parse(fake.dump()).map((d: Record<string, unknown>) => ({ ...d, searchLog: [] })));
import { main, parseArgs } from "../src/cli.ts";
import type { Deps, IO } from "../src/cli.ts";

const KEEP = "The allotment committee meets on the first Tuesday of every month in the church hall.";

function setup(opts: { movesAllowed?: boolean; store?: JobStore; answers?: string[]; words?: string; counted?: Record<string, number>[] } = {}) {
  const wd = world();
  const out: string[] = [];
  const answers = [...(opts.answers ?? [])];
  const io: IO = {
    out: (l) => out.push(l),
    err: (l) => out.push(`ERR ${l}`),
    readWords: async () => opts.words ?? VALUE,
    ask: async () => answers.shift() ?? "",
  };
  const kp = newKeyPair();
  const receipts: SignedReceipt[] = [];
  const store = opts.store ?? new MemoryJobStore();
  const deps: Deps = {
    async connect() {
      const guard = new WordsGuard();
      const meter = new UsageMeter();
      return {
        t: wd.owner.transport, r: new MekoReader(wd.owner.transport, guard, meter), w: new MekoWriter(wd.owner.transport, guard, meter), guard, meter, clock: wd.clock,
        ...(opts.counted ? { countCalls: async (c: Record<string, number>) => { opts.counted!.push(c); } } : {}),
      };
    },
    store,
    signingKey: () => ({ key: kp.privateKey, verifyHint: "unsay verify <file>" }),
    saveReceipt: (id, r) => { receipts.push(r); return `unsay-receipt-${id}.json`; },
    movesAllowed: opts.movesAllowed ?? false,
    verify: () => 0,
    ui: () => 0,
  };
  const run = (...argv: string[]) => main(argv, io, deps);
  const text = () => out.join("\n");
  return { ...wd, out, text, run, receipts, store, publicKey: createPublicKey(kp.privateKey) };
}

async function searchOff(s: ReturnType<typeof setup>) {
  const dp = await datapack(s.w, "studio", true);
  val(await s.w.memoryAdd(dp, WRITER, KEEP));
  await plant(s.w, dp, "a");
  s.fake.advance(12_000);
  return dp;
}

test("the words are only read from the prompt: an argument is never used", async () => {
  const a = parseArgs(["scan", "--datapack", "x", "--about", "gate code", "--words", VALUE]);
  assert.equal(a.flags["datapack"], "x");
  const s = setup({ words: "abc" }); // the prompt gives something too short
  await searchOff(s);
  assert.equal(await s.run("scan", "--datapack", "studio", "--about", LABEL, "--words", VALUE), 1);
  assert.match(s.text(), /at least 4 characters/, "the --words argument was ignored");
});

test("scan lists every copy with the words hidden, and never writes", async () => {
  const s = setup();
  const dp = await searchOff(s);
  const before = contents(s.fake);
  assert.equal(await s.run("scan", "--datapack", "studio", "--about", LABEL), 0);
  assert.match(s.text(), /Found 2 copies/);
  assert.match(s.text(), /Route: clean in place/);
  assert.ok(!s.text().includes(VALUE), "the words never appear in the output");
  assert.equal(contents(s.fake), before, "nothing in Meko changed");
  assert.match(s.text(), /Nothing was removed/);
  void dp;
});

test("--about that contains the words is refused before anything is sent", async () => {
  const s = setup();
  await searchOff(s);
  assert.equal(await s.run("scan", "--datapack", "studio", "--about", `code ${VALUE}`), 1);
  assert.match(s.text(), /contains the exact words/);
});

test("remove asks first: anything but yes removes nothing", async () => {
  const s = setup({ answers: ["no"] });
  await searchOff(s);
  const before = contents(s.fake);
  assert.equal(await s.run("remove", "--datapack", "studio", "--about", LABEL), 1);
  assert.match(s.text(), /Nothing was removed/);
  assert.equal(contents(s.fake), before);
});

test("remove --yes on a search-off datapack: memory Gone, the deleted conversation Hidden, not erased (finding 15); signed receipt verifies; the job store never holds the words", async () => {
  const s = setup();
  await searchOff(s);
  assert.equal(await s.run("remove", "--datapack", "studio", "--about", LABEL, "--yes"), 2, "not Gone: exit 2");
  assert.match(s.text(), /memory: Gone/);
  assert.match(s.text(), /conversation: Hidden, not erased/);
  assert.match(s.text(), /Result: Hidden, not erased/);
  assert.equal(s.receipts.length, 1);
  const v = verifyReceipt(s.receipts[0]!, s.publicKey);
  assert.deepEqual(v.problems, []);
  assert.ok(!(s.store as MemoryJobStore).dump().includes(VALUE));
  assert.ok(!JSON.stringify(s.receipts[0]).includes(VALUE));
  assert.ok(!s.text().includes(VALUE));
});

test("remove on a datapack whose conversation reached search says it needs a move, and removes nothing", async () => {
  const s = setup();
  const dp = await datapack(s.w, "desk", false);
  val(await s.w.memoryAdd(dp, WRITER, KEEP));
  await plant(s.w, dp, "a");
  s.fake.advance(12_000);
  const before = contents(s.fake);
  assert.equal(await s.run("remove", "--datapack", "desk", "--about", LABEL, "--yes"), 2);
  assert.match(s.text(), /needs a move/);
  assert.equal(contents(s.fake), before);
});

test("move is refused while moves are switched off", async () => {
  const s = setup();
  await searchOff(s);
  assert.equal(await s.run("move", "--datapack", "studio", "--about", LABEL), 1);
  assert.match(s.text(), /Moves are switched off/);
});

test("move: warns, copies exactly, checks, then deletes the old datapack only when its name is typed", async () => {
  const wrong = setup({ movesAllowed: true, answers: ["yes", "not-the-name"] });
  const dp = await datapack(wrong.w, "desk", false);
  val(await wrong.w.memoryAdd(dp, WRITER, KEEP));
  await plant(wrong.w, dp, "a");
  wrong.fake.advance(12_000);
  assert.equal(await wrong.run("move", "--datapack", "desk", "--about", LABEL), 1);
  assert.match(wrong.text(), /uses one of the datapacks/i);
  assert.ok(val(await wrong.r.datapackList()).some((d) => d.datapack_id === dp), "old datapack kept after a wrong name");

  const right = setup({ movesAllowed: true, answers: ["yes", "desk"] });
  const dp2 = await datapack(right.w, "desk", false);
  val(await right.w.memoryAdd(dp2, WRITER, KEEP));
  await plant(right.w, dp2, "a");
  right.fake.advance(12_000);
  assert.equal(await right.run("move", "--datapack", "desk", "--about", LABEL), 0, right.text());
  assert.match(right.text(), /The old datapack is deleted/);
  assert.ok(!val(await right.r.datapackList()).some((d) => d.datapack_id === dp2));
  assert.equal(right.receipts.length, 1);
  assert.ok(!right.text().includes(VALUE));
});

test("a shared datapack: remove is refused, check works", async () => {
  const s = setup();
  const teammate = s.fake.account("teammate");
  const tw = new MekoWriter(teammate.transport, new WordsGuard(), new UsageMeter());
  const dp = await datapack(tw, "team-notes", true);
  s.fake.addMember(dp, s.owner.userId, "viewer");
  assert.equal(await s.run("remove", "--datapack", "team-notes", "--about", LABEL, "--yes"), 1);
  assert.match(s.text(), /Only the owner/);
  assert.notEqual(await s.run("check", "--datapack", "team-notes", "--about", LABEL), 1, "check runs on a shared datapack");
  assert.match(s.text(), /Result: /);
});

test("remove resumes after a crash with --resume, without doing any step twice", async () => {
  // A store that "crashes" (throws) on its 4th save, like a process killed mid-job.
  const inner = new MemoryJobStore();
  let saves = 0;
  let crash = true;
  const store: JobStore = {
    load: (id) => inner.load(id),
    save: (st: JobState) => { inner.save(st); if (crash && ++saves === 4) throw new Error("killed"); },
  };
  const s = setup({ store });
  await searchOff(s);
  assert.equal(await s.run("remove", "--datapack", "studio", "--about", LABEL, "--yes"), 1);
  assert.match(s.text(), /Stopped: killed/);
  const jobId = /Job (\S+)\./.exec(s.text())![1]!;
  crash = false;
  assert.equal(await s.run("remove", "--datapack", "studio", "--about", LABEL, "--resume", jobId), 2, s.text());
  assert.match(s.text(), /\(resumed\)/);
  assert.match(s.text(), /Result: Hidden, not erased/);
  assert.equal(s.receipts.length, 1, "one receipt, for the resumed job");
  assert.ok(!/: failed/.test(s.text()), "no step failed on the second run (nothing done twice)");
  const st = inner.load(jobId)!;
  assert.ok(st.finishedAt);
});

test("check --json prints the Checker's report without the words", async () => {
  const s = setup();
  await searchOff(s);
  assert.equal(await s.run("check", "--datapack", "studio", "--about", LABEL, "--json"), 2, "still there before removal");
  const json = JSON.parse(s.out.join("\n"));
  assert.equal(json.overall, "still_there");
  assert.ok(!JSON.stringify(json).includes(VALUE));
  assert.equal(json.questionTexts, undefined);
});

test("unknown datapack and unknown command are plain errors", async () => {
  const s = setup();
  assert.equal(await s.run("scan", "--datapack", "nope", "--about", LABEL), 1);
  assert.match(s.text(), /No datapack called "nope"/);
  assert.equal(await s.run("frobnicate"), 1);
  assert.match(s.text(), /Unknown command/);
});

test("the scan summary is safe to paste: counts only, never the words, label, names, IDs or keys", async () => {
  const s = setup();
  const dp = await searchOff(s);
  // A second datapack whose stored text hides the words in other forms (spaced, lower case).
  const other = await datapack(s.w, "support-desk", false);
  val(await s.w.memoryAdd(other, WRITER, `Customer pasted ${VALUE.toLowerCase().split("").join(" ")} and also ${VALUE} by mistake.`));
  s.fake.advance(12_000);
  for (const name of ["studio", "support-desk"]) {
    s.out.length = 0;
    assert.equal(await s.run("scan", "--datapack", name, "--about", LABEL), 0);
    const start = s.out.findIndex((l) => l.startsWith("---- Unsay scan summary"));
    const end = s.out.findIndex((l) => l.startsWith("---- end of summary"));
    assert.ok(start >= 0 && end > start, "the summary is printed");
    const summary = s.out.slice(start, end + 1).join("\n");
    assert.match(summary, /copies found: \d+/);
    const compact = summary.toLowerCase().replace(/[^a-z0-9]/g, "");
    assert.ok(!compact.includes(VALUE.toLowerCase().replace(/[^a-z0-9]/g, "")), "no words, in any spacing or case");
    for (const banned of [LABEL, "studio", "support-desk", dp, other, KEEP.slice(0, 20), "mko_", "Bearer"]) {
      assert.ok(!summary.includes(banned), `summary holds ${banned}`);
    }
    assert.ok(!/[0-9a-f]{8}-[0-9a-f]{4}-|[0-9a-f]{32}/.test(summary), "no IDs");
  }
});

test("the hackathon account's command-line calls go into the one tally: every call of the run, once", async () => {
  const counted: Record<string, number>[] = [];
  const s = setup({ counted });
  await searchOff(s);
  assert.equal(await s.run("scan", "--datapack", "studio", "--about", LABEL), 0);
  assert.equal(counted.length, 1, "counted once, when the run ends");
  const searches = (counted[0]!["context_search"] ?? 0) + (counted[0]!["memory_search"] ?? 0) + (counted[0]!["knowledgebase_search"] ?? 0);
  assert.ok(searches > 0, "the scan's searches are in it");
  const summary = s.out.find((l) => l.startsWith("Meko calls:"))!;
  assert.equal(summary, `Meko calls: ${searches} searches, ${counted[0]!["conversation_add_message"] ?? 0} turns`, "the same calls the summary reports");
});

