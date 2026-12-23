"use client";
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Places } from "@/components/places.tsx";
import type { Place } from "@/components/places.tsx";
import { ResultBadge, resultWords } from "@/components/result.tsx";
import type { JobView } from "@/lib/jobs.ts";

const post = async (url: string, body: unknown) => {
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? "That did not work.");
  return data;
};

export function ScanFlow() {
  const params = useSearchParams();
  const datapackId = params.get("dp") ?? "";
  const [label, setLabel] = useState("");
  const [words, setWords] = useState("");
  const [job, setJob] = useState<JobView | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [confirm, setConfirm] = useState(false);
  const [typed, setTyped] = useState("");

  // Poll while the job runs.
  useEffect(() => {
    if (!job || !["running", "checking"].includes(job.state)) return;
    const t = setInterval(async () => {
      const res = await fetch(`/api/job/${job.id}`, { cache: "no-store" });
      if (res.ok) setJob(await res.json());
    }, 1500);
    return () => clearInterval(t);
  }, [job]);

  async function scan(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const j: JobView = await post("/api/scan", { datapackId, label, words });
      setWords(""); // the words leave the browser's state once the server has them
      setJob(j);
      setChosen(new Set(j.copies.map((c) => c.key)));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function start() {
    if (!job) return;
    setBusy(true);
    setError(null);
    try { setJob(await post(`/api/job/${job.id}/approve`, { keys: [...chosen] })); } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  }

  async function deleteOld(e: React.FormEvent) {
    e.preventDefault();
    if (!job) return;
    setBusy(true);
    setError(null);
    try { setJob(await post(`/api/job/${job.id}/delete-old`, { typedName: typed })); } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  }

  const places: Place[] = useMemo(() => (job?.copies ?? []).map((c) => {
    const o = job?.outcomes.find((x) => x.key === c.key);
    const state: Place["state"] = !o ? (job?.state === "running" && chosen.has(c.key) ? "removing" : "found")
      : ["removed", "cleaned"].includes(o.outcome) ? "removed" : "kept";
    return { key: c.key, place: c.place, preview: c.preview, state, ...(o && state === "kept" ? { note: resultWords(o.outcome) + (o.error ? ` Meko answered ${o.error.code}${o.error.detail ? `: ${o.error.detail}` : ""}.` : "") } : {}) };
  }), [job, chosen]);

  if (!datapackId) return <p className="mt-8">Pick a datapack first on <a className="underline" href="/connect">Your datapack</a>.</p>;

  if (!job) {
    return (
      <form onSubmit={scan} className="mt-8 max-w-xl space-y-6">
        {error && <p role="alert" className="border-l-4 border-there bg-paper-deep px-4 py-3">{error}</p>}
        <label className="block">
          <span className="block text-lg">What is it about?</span>
          <span className="block text-sm text-ink-soft">Used for searching. For example: <em>Stripe key</em> or <em>refund window</em>.</span>
          <input required minLength={3} maxLength={120} value={label} onChange={(e) => setLabel(e.target.value)} className="mt-2 w-full border border-rule bg-white/60 px-3 py-2" />
        </label>
        <label className="block">
          <span className="block text-lg">The exact words to remove</span>
          <span className="block text-sm text-ink-soft">Never sent in a search and never saved. Matched on our server, then forgotten.</span>
          <input
            required minLength={4} maxLength={500} value={words} onChange={(e) => setWords(e.target.value)}
            type="password" autoComplete="off" spellCheck={false} autoCorrect="off" autoCapitalize="off"
            className="mt-2 w-full border border-rule bg-white/60 px-3 py-2 font-mono"
          />
        </label>
        <button disabled={busy} className="bg-ink px-6 py-3 text-lg text-paper disabled:opacity-60">{busy ? "Looking in every place…" : "Find every copy"}</button>
        <p className="text-sm text-ink-soft">Finding only reads. Nothing is removed until you confirm.</p>
      </form>
    );
  }

  const findable = job.copies.filter((c) => c.searchable);
  const onFile = job.copies.filter((c) => !c.searchable);
  const isMove = job.route.route === "move";

  return (
    <div className="mt-8 space-y-10">
      {error && <p role="alert" className="border-l-4 border-there bg-paper-deep px-4 py-3">{error}</p>}
      {job.secretWarning && (
        <p role="alert" className="border-l-4 border-there bg-paper-deep px-4 py-3 text-lg">
          <strong>Change this key first.</strong> Anyone who already saw it can still use it. Unsay stops your agents repeating it.
        </p>
      )}

      <section>
        <h2 className="font-display text-3xl">{job.copies.length === 0 ? "No copies found" : `${job.copies.length} cop${job.copies.length === 1 ? "y" : "ies"} in ${job.datapackName}`}</h2>
        {job.storesCantTell.length > 0 && <p className="mt-2 text-ink-soft">Some places could not be read in full ({job.storesCantTell.join(", ")}), so the result there will be Can't tell.</p>}
        {job.tooMany && <p className="mt-2">More than 25 copies matched. Please use more specific words.</p>}
        {job.copies.length > 0 && (
          <>
            {findable.length > 0 && <h3 className="mt-6 text-lg">Agents can find these</h3>}
            <div className="mt-3"><Places items={places.filter((p) => findable.some((c) => c.key === p.key))} /></div>
            {onFile.length > 0 && <h3 className="mt-6 text-lg">Still on file, but agents can't search it</h3>}
            <div className="mt-3"><Places items={places.filter((p) => onFile.some((c) => c.key === p.key))} /></div>
          </>
        )}
      </section>

      {job.state === "scanned" && job.copies.length > 0 && (
        <section className="border-t border-rule pt-8">
          <h2 className="font-display text-3xl">{isMove ? "Move to a fresh datapack" : "Clean this in place"}</h2>
          <p className="mt-3 max-w-2xl text-lg">{job.route.reason}</p>
          {isMove && (
            <ul className="mt-4 list-disc space-y-1 pl-6 text-ink-soft">{job.moveWarnings.map((w) => <li key={w}>{w}</li>)}</ul>
          )}
          <fieldset className="mt-6">
            <legend className="text-lg">What will happen to each copy</legend>
            <ul className="mt-3 divide-y divide-rule border-y border-rule">
              {job.copies.map((c) => (
                <li key={c.key} className="flex gap-3 py-3">
                  <input
                    id={`c-${c.key}`} type="checkbox" className="mt-1.5 size-4" checked={chosen.has(c.key)} disabled={isMove}
                    onChange={(e) => { const n = new Set(chosen); e.target.checked ? n.add(c.key) : n.delete(c.key); setChosen(n); }}
                  />
                  <label htmlFor={`c-${c.key}`}><span className="block">{c.place}</span><span className="block text-sm text-ink-soft">{c.plan}</span></label>
                </li>
              ))}
            </ul>
          </fieldset>
          {isMove && !job.movesAllowed ? (
            <p className="mt-6 border-l-4 border-ink bg-paper-deep px-4 py-3">Moves are switched off on this server for now. Nothing has been changed.</p>
          ) : (
            <div className="mt-6 space-y-4">
              <label className="flex gap-3">
                <input type="checkbox" className="mt-1.5 size-4" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} />
                <span>{isMove
                  ? "Create the new datapack and copy what stays. The old one is only deleted later, after the check passes and I type its name."
                  : `Remove ${chosen.size} cop${chosen.size === 1 ? "y" : "ies"}. This cannot be undone.`}</span>
              </label>
              <button disabled={!confirm || busy || chosen.size === 0} onClick={start} className="bg-ink px-6 py-3 text-lg text-paper disabled:opacity-50">
                {isMove ? "Start the move" : "Take it back"}
              </button>
            </div>
          )}
        </section>
      )}

      {job.state !== "scanned" && (
        <section className="border-t border-rule pt-8" aria-live="polite">
          <h2 className="font-display text-3xl">{job.state === "done" ? "Done" : job.state === "failed" ? "Stopped" : job.state === "stopped" ? "Stopped, nothing deleted" : "Working…"}</h2>
          <ol className="mt-4 space-y-2">
            {job.events.map((e, i) => <li key={i}><span className="text-sm text-ink-soft">{new Date(e.at).toLocaleTimeString()}</span> {e.text}</li>)}
          </ol>
          {job.report && (
            <p className="mt-6">Checker: <ResultBadge result={job.report.overall} /></p>
          )}
          {job.state === "awaiting_delete" && job.move?.status === "ready_to_check" && (
            <form onSubmit={deleteOld} className="mt-6 max-w-xl space-y-3">
              <p>What did not move: {job.move.left.teammateMemories.length} teammate memories, {job.move.left.promoted.length} shared memories, {job.move.left.files.length} files, {job.move.left.conversations} past conversations.</p>
              <label className="block">
                <span className="block">Type <strong>{job.datapackName}</strong> to delete the old datapack</span>
                <input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" spellCheck={false} className="mt-2 w-full border border-rule bg-white/60 px-3 py-2" />
              </label>
              <button disabled={busy || typed !== job.datapackName || !job.report?.passed} className="bg-there px-6 py-3 text-paper disabled:opacity-50">Delete the old datapack</button>
            </form>
          )}
          {job.receiptId && <a href={`/receipt/${job.receiptId}`} className="mt-6 inline-block bg-ink px-6 py-3 text-lg text-paper">See the receipt</a>}
        </section>
      )}
    </div>
  );
}
