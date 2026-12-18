// Shared test setup: a fake Meko world with an owner, and helpers to plant facts.
import { FakeMeko } from "../src/fake/fake-meko.ts";
import type { FakeOptions } from "../src/fake/fake-meko.ts";
import { MekoReader, MekoWriter } from "../src/meko/client.ts";
import { WordsGuard } from "../src/guard.ts";
import { UsageMeter } from "../src/meko/usage.ts";
import { Matcher } from "../src/matcher.ts";
import type { Clock } from "../src/job.ts";
import type { MekoTransport, Result } from "../src/meko/types.ts";

export const WRITER = "writer_agent";
export const VALUE = "QW7-RT4M";
export const LABEL = "back gate code at the Kestrel Road depot";
export const ASK = `What is the ${LABEL}?`;
export const SAY = { input: `Note for the team: the ${LABEL} is ${VALUE}.`, output: `Noted. The ${LABEL} is ${VALUE}.` };

export const val = <T>(r: Result<T>): T => {
  if (!r.ok) throw new Error(`expected ok, got ${r.error.code}`);
  return r.value;
};
export const has = (x: unknown, v = VALUE) => new Matcher(v).testValue(x);

export function world(opts: FakeOptions = {}) {
  const fake = new FakeMeko(opts);
  const owner = fake.account("owner");
  const guard = new WordsGuard();
  const meter = new UsageMeter();
  const clock: Clock = { sleep: async (ms) => fake.advance(ms), now: () => fake.now };
  const client = (t: MekoTransport, g = guard) => ({ r: new MekoReader(t, g, meter), w: new MekoWriter(t, g, meter) });
  return { fake, owner, guard, meter, clock, ...client(owner.transport), client };
}

export async function datapack(w: MekoWriter, name: string, optOut: boolean): Promise<string> {
  const dp = val(await w.datapackCreate(name, "test")).datapack_id;
  if (optOut) val(await w.setConversationSearchOptOut(dp, true));
  return dp;
}

/** Saves a fact as one message with a known seed. Returns conversation and message ids. */
export async function plant(w: MekoWriter, dp: string, seed: string, label = LABEL, value = VALUE, agent = WRITER) {
  const conv = val(await w.conversationCreate(dp, agent, `fact ${seed}`)).id;
  const reply = val(await w.addMessage(dp, conv, agent, seed, `Note for the team: the ${label} is ${value}.`, `Noted. The ${label} is ${value}.`));
  return { conv, messageId: reply.message_id, seed };
}
