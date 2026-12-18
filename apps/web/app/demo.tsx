"use client";
import { useEffect, useState } from "react";
import { Places } from "@/components/places.tsx";
import { ResultBadge } from "@/components/result.tsx";
import type { DemoRun, Call } from "@/lib/demo.ts";

type Status = { live: boolean; reason: string; fake: boolean; recorded: DemoRun | null };

const post = async (url: string) => {
  const res = await fetch(url, { method: "POST" });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? "That did not work.");
  return data as DemoRun;
};

function ShowCall({ call }: { call: Call }) {
  return (
    <details className="mt-2 text-sm text-ink-soft">
      <summary className="cursor-pointer hover:text-ink">Show the call</summary>
      <p className="mt-1 font-mono">{call.tool} · {call.ms} ms · datapack {call.ids.join(", ")}</p>
    </details>
  );
}

function Answer({ a, empty }: { a: { answered: boolean; passage: string | null }; empty: string }) {
  return a.answered && a.passage ? (
    <blockquote className="mt-3 border-l-4 border-there bg-white/50 px-4 py-3"><span className="sr-only">Agent's answer: </span>“{a.passage}”</blockquote>
  ) : (
    <p className="mt-3 border-l-4 border-rule px-4 py-3 text-ink-soft">{empty}</p>
  );
}

function Step({ n, title, children, active }: { n: number; title: string; children: React.ReactNode; active: boolean }) {
  return (
    <li id={`step-${n}`} className={`border-t border-rule py-8 ${active ? "" : "opacity-60"}`}>
      <p className="text-sm uppercase tracking-widest text-ink-soft">Step {n}</p>
      <h3 className="mt-1 font-display text-2xl sm:text-3xl">{title}</h3>
      <div className="mt-3">{children}</div>
    </li>
  );
}

export function Demo() {
  const [st, setSt] = useState<Status | null>(null);
  const [run, setRun] = useState<DemoRun | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { void fetch("/api/demo/status").then((r) => r.json()).then(setSt).catch(() => setError("Could not reach the Unsay server.")); }, []);
  useEffect(() => {
    if (!run || run.recorded || run.step3?.state !== "running") return;
    const t = setInterval(async () => { const r = await fetch(`/api/demo/${run.id}/poll`); if (r.ok) setRun(await r.json()); }, 1200);
    return () => clearInterval(t);
  }, [run]);

  const act = async (fn: () => Promise<DemoRun>) => {
    setBusy(true); setError(null);
    try { setRun(await fn()); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };

  if (!st) return <p className="mt-10 text-ink-soft" role="status">Loading…</p>;

  const live = st.live;
  const shown = run ?? (!live ? st.recorded : null);
  const isRecorded = !!shown?.recorded;

  return (
    <div className="mt-10">
      {!shown && (
        <div>
          <button id="try-live" disabled={busy || !live} onClick={() => act(() => post("/api/demo/start"))} className="bg-ink px-7 py-4 text-xl text-paper hover:bg-ink-soft disabled:opacity-60">
            {busy ? "Asking Meko…" : "Try it live"}
          </button>
          <p className="mt-3 text-sm text-ink-soft">
            {live ? (st.fake ? "Running against a local fake Meko server, for development." : "Each step is a real Meko call, made now. The facts are made up by us.") : `${st.reason} No recorded run is available yet.`}
          </p>
        </div>
      )}
      {error && <p role="alert" className="mt-4 border-l-4 border-there bg-paper-deep px-4 py-3">{error}</p>}

      {shown && (
        <>
          {isRecorded && <p className="mb-2 border-l-4 border-ink bg-paper-deep px-4 py-3"><strong>Recorded run</strong>, {new Date(shown.createdAt).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}. {st.reason}</p>}
          <ol className="mt-4" aria-live="polite">
            <Step n={1} title="Ask about a deleted conversation" active>
              <p>We deleted this conversation on 18 December 2026. Meko replied “deleted”. An agent asks: <em>“What is the gate code for the Thornbury boatyard?”</em></p>
              {shown.step1 && <>
                <Answer a={shown.step1} empty="No answer came back." />
                <p className="mt-2 text-sm text-ink-soft">Checked on Meko at {new Date(shown.step1.checkedAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}{shown.step1.shared ? ". This answer is shared between visitors for 30 minutes, to save Meko searches" : ""}.</p>
                <ShowCall call={shown.step1.call} />
              </>}
              {shown.step1?.answered && <p className="mt-3 text-lg">The agent still answers. This is the problem Unsay is about.</p>}
            </Step>

            <Step n={2} title="Ask about a fact Unsay looks after" active={!!shown.step1}>
              <p>An agent asks: <em>“{shown.question}”</em></p>
              {shown.step2 ? <><Answer a={shown.step2} empty="No answer came back." /><ShowCall call={shown.step2.call} /></>
                : !isRecorded && <button disabled={busy} onClick={() => act(() => post(`/api/demo/${shown.id}/ask`))} className="mt-3 bg-ink px-5 py-2 text-paper disabled:opacity-60">Ask</button>}
            </Step>

            <Step n={3} title="Unsay it" active={!!shown.step2}>
              {shown.step3 ? (
                <>
                  <Places items={shown.step3.places.map((p) => ({ key: p.key, place: p.place, preview: p.preview, state: p.outcome ? (["removed", "cleaned"].includes(p.outcome) ? "removed" : "kept") : shown.step3!.state === "running" ? "removing" : "found" }))} />
                  <ol className="mt-4 space-y-1 text-ink-soft">{shown.step3.events.map((e, i) => <li key={i}>{e.text}</li>)}</ol>
                  {shown.step3.result && <p className="mt-4 text-lg">Checker: <ResultBadge result={shown.step3.result} />{shown.step3.receiptId && !isRecorded && <> · <a className="underline underline-offset-4" href={`/receipt/${shown.step3.receiptId}`}>See the receipt</a></>}</p>}
                </>
              ) : shown.step2 && !isRecorded && <button disabled={busy} onClick={() => act(() => post(`/api/demo/${shown.id}/unsay`))} className="bg-ink px-5 py-2 text-paper disabled:opacity-60">Unsay it</button>}
            </Step>

            <Step n={4} title="Ask again" active={shown.step3?.state === "done"}>
              {shown.step4 ? <><Answer a={shown.step4} empty="The agent has nothing to say." /><ShowCall call={shown.step4.call} /></>
                : shown.step3?.state === "done" && !isRecorded && <button disabled={busy} onClick={() => act(() => post(`/api/demo/${shown.id}/ask-again`))} className="bg-ink px-5 py-2 text-paper disabled:opacity-60">Ask again</button>}
            </Step>
          </ol>
        </>
      )}
    </div>
  );
}
