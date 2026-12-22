import { notFound } from "next/navigation";
import { ResultBadge, resultWords } from "@/components/result.tsx";
import { loadReceipt } from "@/lib/receipts.ts";
import { VerifyButton } from "./verify-button.tsx";

export const metadata = { title: "Receipt · Unsay", robots: { index: false } };

const STORE: Record<string, string> = {
  memory: "Memories", promoted: "Shared (promoted) memories", conversation: "Past conversations", knowledge_base: "Knowledge-base files",
  search_only: "Deleted conversations still in search", memory_derived: "Memories made from the message",
};

export default async function ReceiptPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const r = await loadReceipt(id);
  if (!r) notFound();
  const before = Object.entries(r.counts_before);
  return (
    <article className="pt-6">
      <p className="text-sm uppercase tracking-widest text-ink-soft">Receipt · {new Date(r.checked_at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}</p>
      <h1 className="mt-3"><ResultBadge result={r.result} big /></h1>
      <p className="mt-4 max-w-2xl text-lg">
        {r.route === "move" ? "Moved to a fresh datapack, then the old one was deleted." : "Cleaned in place."}{" "}
        {r.old_datapack_refused === true && "Meko now refuses the old datapack's ID."}
      </p>

      <section className="mt-10 grid gap-10 sm:grid-cols-2">
        <div>
          <h2 className="font-display text-2xl">What was found</h2>
          <ul className="mt-3 space-y-1">{before.length ? before.map(([s, n]) => <li key={s}>{STORE[s] ?? s}: {n}</li>) : <li>Nothing</li>}</ul>
        </div>
        <div>
          <h2 className="font-display text-2xl">What was done</h2>
          <ul className="mt-3 space-y-1">{r.actions.length ? r.actions.map((a, i) => <li key={i}>{STORE[a.store] ?? a.store}: {resultWords(a.result)} <span className="text-sm text-ink-soft">({a.tool})</span></li>) : <li>Nothing</li>}</ul>
        </div>
      </section>

      <section className="mt-10">
        <h2 className="font-display text-2xl">How it was checked</h2>
        <p className="mt-2 max-w-2xl text-ink-soft">A separate Checker, in fresh sessions, asked {r.checks[0]?.questions_asked ?? 0} differently worded questions. An empty answer only counts if the same kind of search had just found something it should.</p>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[560px] border-y border-rule text-left">
            <thead><tr className="text-sm text-ink-soft"><th className="py-2">Place</th><th>Read in full</th><th>Control found</th><th>Still found</th><th>Result</th></tr></thead>
            <tbody className="divide-y divide-rule">
              {r.checks.map((c) => (
                <tr key={c.store}>
                  <td className="py-2">{STORE[c.store] ?? c.store}</td>
                  <td>{c.listing.complete === null ? "Cannot be listed" : c.listing.complete ? "Yes" : "No"}</td>
                  <td>{c.control.found ? "Yes" : "No"}</td>
                  <td>{c.found.by_search + c.found.live + c.found.stored_only}</td>
                  <td><ResultBadge result={c.result} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="mt-10 max-w-2xl">
        <h2 className="font-display text-2xl">What this does not prove</h2>
        <p className="mt-2 text-ink-soft">{r.limits}</p>
      </section>

      <section className="mt-10 flex flex-wrap items-start gap-4">
        <a href={`/api/receipt/${id}`} className="bg-ink px-4 py-2 text-paper">Download receipt</a>
        <VerifyButton receipt={r as unknown as Record<string, unknown>} />
      </section>
      <p className="mt-6 text-sm text-ink-soft">Anyone can check it offline: <code>node scripts/verify.mjs receipt.json</code></p>
    </article>
  );
}
