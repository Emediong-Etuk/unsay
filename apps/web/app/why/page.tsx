import { logTrace } from "@/lib/demo.ts";

export const metadata = { title: "Why it does what it does · Unsay" };
// The trace is read from Meko on each visit.
export const dynamic = "force-dynamic";

// Every statement here comes from a file in evidence/ (see docs/MEKO_FINDINGS.md).
const DECISIONS: { title: string; because: string; source: string }[] = [
  {
    title: "It never trusts “deleted”.",
    because: "We deleted two conversations at 12:32:52 UTC on 18 December 2026. Meko answered “deleted”, and about 3 hours later they had left the conversation list, but an agent's search still returned the full text of the first. At about 3 h 50 min it still did.",
    source: "Findings 7 and 14 (B6)",
  },
  {
    title: "It treats a teammate's agent as a reader too.",
    because: "A second Meko account, invited to the datapack as a Viewer, asked about the deleted fact from a fresh session and got it back.",
    source: "Finding 13 (B5, 1 of 1)",
  },
  {
    title: "It cleans in place only when conversation search was off.",
    because: "With search off from the start, a message never enters Meko's search index. Saving it again with the same seed and neutral words, then deleting its memories, left nothing to find: 20 of 20 facts, including 3 where the connection was closed right after Meko answered “accepted”.",
    source: "B1",
  },
  {
    title: "It reads back every cleaning save.",
    because: "“Accepted” does not prove a save happened. Unsay reads each one back, tries up to 5 times, and otherwise says “Hidden, not erased”, never “Gone”.",
    source: "Trap 10; finding 5",
  },
  {
    title: "Otherwise it moves to a fresh datapack.",
    because: "Nothing but deleting the datapack removes a past message from Meko's search index. A move copies everything you keep, checks every copy word for word, and only then deletes the old datapack, after you type its name. Afterwards Meko refuses the old datapack's ID.",
    source: "B2: 9 of 9 kept memories matched; the taken-back value was not found",
  },
  {
    title: "It checks shared memories with the right search.",
    because: "After a memory was promoted to the shared knowledge base, Meko's general search did not return it, but the knowledge-base search did. So an empty general search proves nothing there. Meko's tool refuses to delete a promoted memory; its REST endpoint does it.",
    source: "Finding 8 (B4, 1 of 1)",
  },
  {
    title: "It waits before calling a deleted conversation gone.",
    because: "With search off, a deleted conversation was still readable 30 minutes later and gone from both the list and direct reads at 60 minutes. Until both show it gone, the result is “Hidden, not erased”.",
    source: "Finding 15 (B8, 1 of 1)",
  },
  {
    title: "An empty answer only counts if a control comes back.",
    because: "A search that fails can look exactly like a search that found nothing. So before saying “Gone”, the Checker searches for something that should still be there. If that does not come back, the result is “Can't tell”.",
    source: "Trap 4; BUILD_PROMPT 6.5",
  },
  {
    title: "It never sends your words in a search.",
    because: "The words to take back are matched on our server and never sent to Meko or saved. One guard checks every outgoing call and blocks any that contains them.",
    source: "Tests: guard and leak checks",
  },
];

export default async function WhyPage() {
  const trace = await logTrace();
  return (
    <section className="max-w-3xl pt-6">
      <h1 className="font-display text-4xl tracking-tight sm:text-5xl">Why it does what it does</h1>
      <p className="mt-4 text-lg text-ink-soft">Each rule comes from something we measured on live Meko in December 2026.</p>
      <ol className="mt-10 space-y-8">
        {DECISIONS.map((d, i) => (
          <li key={i} className="border-t border-rule pt-6">
            <h2 className="font-display text-2xl">{d.title}</h2>
            <p className="mt-2 text-lg">{d.because}</p>
            <p className="mt-2 text-sm text-ink-soft">Measured: {d.source}</p>
          </li>
        ))}
      </ol>

      <h2 className="mt-16 font-display text-3xl tracking-tight">Each job&apos;s own decisions</h2>
      {trace.state === "ok" && trace.jobs.length > 0 ? (
        <>
          <p className="mt-3 text-ink-soft">Read back from Meko just now: each job writes its decisions into Unsay&apos;s own datapack, <code>unsay-log</code>, as turns of one conversation. Nothing here comes from our own database, and none of it holds the words.</p>
          <ol className="mt-6 space-y-10">
            {trace.jobs.map((j) => (
              <li key={j.conversationId} className="border-t border-rule pt-6">
                <h3 className="font-display text-xl">Job {j.jobId}</h3>
                <ol className="mt-3 space-y-4">
                  {j.turns.map((t) => (
                    <li key={t.messageId} id={`turn-${t.messageId}`}>
                      <p className="font-medium">{t.step}</p>
                      <p className="mt-1">{t.because}</p>
                      <p className="mt-1 text-sm text-ink-soft">
                        <a href={`#turn-${t.messageId}`} className="underline">Recorded turn {t.messageId.slice(0, 12)}</a>
                        {" "}in conversation {j.conversationId.slice(0, 12)} of unsay-log{t.at ? `, ${t.at}` : ""}
                      </p>
                    </li>
                  ))}
                </ol>
              </li>
            ))}
          </ol>
        </>
      ) : (
        <p className="mt-3 text-ink-soft">
          {trace.state === "ok" ? "No job has been recorded in unsay-log yet." : trace.state === "error" ? "unsay-log could not be read just now." : "Each job's own decisions will show here, read back from Unsay's own datapack on Meko, unsay-log. Meko has not let us create it yet: three tries on 22 and 23 December answered INTERNAL_ERROR (finding 19)."}
        </p>
      )}
    </section>
  );
}
