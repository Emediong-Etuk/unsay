// Local development only (UNSAY_FAKE_MEKO=1): the site talks to the in-process fake Meko
// server instead of live Meko, so the flow can be tried and tested without spending.
// Token "fake" connects as the owner. All facts here are made up.
import { FakeMeko, MekoWriter, WordsGuard, UsageMeter } from "@unsay/core";
import type { Clock } from "@unsay/core";

export const FAKE = () => process.env.UNSAY_FAKE_MEKO === "1";

type World = { fake: FakeMeko; owner: ReturnType<FakeMeko["account"]>; clock: Clock };
const g = globalThis as unknown as { __unsayFake?: Promise<World> };

async function seed(): Promise<World> {
  const fake = new FakeMeko();
  const owner = fake.account("owner");
  const w = new MekoWriter(owner.transport, new WordsGuard(), new UsageMeter());
  const ok = <T>(r: { ok: true; value: T } | { ok: false; error: { code: string } }): T => { if (!r.ok) throw new Error(r.error.code); return r.value; };
  const say = async (dp: string, seed: string, input: string, output: string) => {
    const c = ok(await w.conversationCreate(dp, "team_agent", input.slice(0, 40)));
    ok(await w.addMessage(dp, c.id, "team_agent", seed, input, output));
  };
  const off = ok(await w.datapackCreate("studio-notes", "Search off from the start")).datapack_id;
  ok(await w.setConversationSearchOptOut(off, true));
  await say(off, "s1", "Note for the team: the side door code at the Larch Street studio is 4471-KX.", "Noted. The side door code at the Larch Street studio is 4471-KX.");
  await say(off, "s2", "Reminder: the studio plant watering rota changes every second Monday morning.", "Noted, the plant watering rota changes every second Monday.");
  const on = ok(await w.datapackCreate("support-desk", "Search on (Meko's default)")).datapack_id;
  await say(on, "s3", "Our refund window for annual plans is 45 days from the renewal date, not 30.", "Understood: annual plan refunds are allowed for 45 days after renewal.");
  await say(on, "s4", "The support rota for the Easter weekend is Priya on Saturday and Tom on Sunday.", "Noted the Easter support rota: Priya Saturday, Tom Sunday.");
  fake.advance(15_000);
  ok(await w.memoryAdd(on, "team_agent", "Customers on the starter plan get email support only, with replies within two working days."));
  ok(await w.memoryAdd(off, "team_agent", "The studio printer on the first floor needs A3 paper restocked every Friday afternoon."));
  const clock: Clock = { sleep: async (ms) => { fake.advance(ms); await new Promise((r) => setTimeout(r, Math.min(150, ms / 100))); }, now: () => fake.now };
  return { fake, owner, clock };
}

export const fakeWorld = () => (g.__unsayFake ??= seed());
