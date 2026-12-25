"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Places } from "@/components/places.tsx";
import { ResultBadge } from "@/components/result.tsx";
import type { DemoRun, Call, Leak } from "@/lib/demo.ts";

type Status = { live: boolean; reason: string; fake: boolean; recorded: DemoRun | null };
type Ans = { answered: boolean; passage: string | null; leak?: Leak };

const post = async (url: string) => {
  const res = await fetch(url, { method: "POST" });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error ?? "That did not work."), { showRecorded: data.showRecorded === true });
  return data as DemoRun;
};

const recordedLabel = (iso: string) => {
  const d = new Date(iso);
  const day = d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  const time = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  return `Recorded on ${day}, ${time}`;
};

/** Runs saved before leak positions were recorded: mark the code after "… is". */
function leakOf(a: Ans): Leak {
  if (a.leak) return a.leak;
  if (!a.passage) return [];
  const m = /\bis\s+([A-Z0-9][A-Z0-9-]{2,})/.exec(a.passage);
  if (!m) return [];
  const code = m[1]!;
  const out: Leak = [];
  for (let i = a.passage.indexOf(code); i >= 0; i = a.passage.indexOf(code, i + code.length)) out.push({ start: i, end: i + code.length });
  return out;
}

function Marked({ text, leak }: { text: string; leak: Leak }) {
  const out: React.ReactNode[] = [];
  let at = 0;
  for (const [i, s] of [...leak].sort((x, y) => x.start - y.start).entries()) {
    if (s.start < at) continue;
    out.push(text.slice(at, s.start));
    out.push(<mark key={i} className="bg-there/15 px-0.5 font-semibold text-there"><span className="sr-only">leaked: </span>{text.slice(s.start, s.end)}</mark>);
    at = s.end;
  }
  out.push(text.slice(at));
  return <>{out}</>;
}

function ShowCall({ call }: { call: Call }) {
  return (
    <details className="mt-2 text-sm text-ink-soft">
      <summary className="min-h-11 cursor-pointer py-2 hover:text-ink">Show the call</summary>
      <p className="font-mono break-all">{call.tool} · {call.ms} ms · datapack {call.ids.join(", ")}</p>
    </details>
  );
}

function Answer({ a, empty }: { a: Ans; empty: string }) {
  const reduce = useReducedMotion();
  const has = a.answered && a.passage;
  return (
    <motion.div initial={reduce ? false : { opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.45, ease: "easeOut" }}>
      {has ? (
        <blockquote className="mt-3 border-l-4 border-there bg-white/60 px-4 py-3 text-lg">
          <p className="mb-1 text-xs uppercase tracking-widest text-there">The agent answers</p>
          “<Marked text={a.passage!} leak={leakOf(a)} />”
        </blockquote>
      ) : (
        <p className="mt-3 border-l-4 border-gone bg-white/40 px-4 py-3 text-lg text-ink-soft">{empty}</p>
      )}
    </motion.div>
  );
}

type StepState = "done" | "current" | "todo";

function Step({ n, title, state, children }: { n: number; title: string; state: StepState; children: React.ReactNode }) {
  const last = n === 4;
  return (
    <li id={`step-${n}`} className="relative scroll-mt-24 pb-10 pl-14 last:pb-0" aria-current={state === "current" ? "step" : undefined}>
      {!last && <span aria-hidden className={`absolute left-[19px] top-10 bottom-0 w-[2px] ${state === "done" ? "bg-ink" : "bg-rule"}`} />}
      <span
        aria-hidden
        className={`absolute left-0 top-0 grid h-10 w-10 place-items-center rounded-full border-2 font-display text-lg transition-colors duration-500 ${
          state === "done" ? "border-ink bg-ink text-paper" : state === "current" ? "border-ink bg-paper text-ink" : "border-rule bg-paper text-ink-soft"
        }`}
      >
        {n}
      </span>
      <div className={`transition-opacity duration-500 ${state === "todo" ? "opacity-55" : ""}`}>
        <p className="text-sm uppercase tracking-widest text-ink-soft">Step {n} of 4</p>
        <h3 className="mt-0.5 font-display text-2xl sm:text-3xl">{title}</h3>
        <div className="mt-3">{children}</div>
      </div>
    </li>
  );
}

function Progress({ done }: { done: number }) {
  return (
    <div className="mb-8">
      <div className="flex gap-1.5" role="progressbar" aria-valuemin={0} aria-valuemax={4} aria-valuenow={done} aria-label="Demo progress">
        {[0, 1, 2, 3].map((i) => (
          <span key={i} className="h-1.5 flex-1 overflow-hidden bg-rule">
            <motion.span className="block h-full bg-ink" initial={false} animate={{ width: i < done ? "100%" : "0%" }} transition={{ duration: 0.5, ease: "easeOut" }} />
          </span>
        ))}
      </div>
      <p className="mt-2 text-sm text-ink-soft">{done === 4 ? "All four steps done." : `${done} of 4 steps done`}</p>
    </div>
  );
}

const btn = "min-h-11 bg-ink px-5 py-2 text-paper transition-colors hover:bg-ink-soft disabled:opacity-60";

export function Demo() {
  const [st, setSt] = useState<Status | null>(null);
  const [run, setRun] = useState<DemoRun | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A live start that failed on our side: show the recorded run instead.
  const [fallback, setFallback] = useState(false);
  const stRef = useRef<Status | null>(null);
  const runRef = useRef<DemoRun | null>(null);
  const busyRef = useRef(false);
  stRef.current = st; runRef.current = run; busyRef.current = busy;

  useEffect(() => { void fetch("/api/demo/status").then((r) => r.json()).then(setSt).catch(() => setError("Could not reach the Unsay server.")); }, []);
  useEffect(() => {
    if (!run || run.recorded || run.step3?.state !== "running") return;
    const t = setInterval(async () => { const r = await fetch(`/api/demo/${run.id}/poll`); if (r.ok) setRun(await r.json()); }, 1200);
    return () => clearInterval(t);
  }, [run]);

  const act = useCallback(async (fn: () => Promise<DemoRun>) => {
    setBusy(true); setError(null);
    try { setRun(await fn()); } catch (e) {
      const err = e as Error & { showRecorded?: boolean };
      if (err.showRecorded && stRef.current?.recorded) setFallback(true);
      setError(err.showRecorded && !stRef.current?.recorded ? "Something went wrong on our side. Please try again later." : err.message);
    } finally { setBusy(false); }
  }, []);

  // "Try it yourself" in the hero: go to step 1 and ask, if the live demo is on.
  useEffect(() => {
    const onTry = () => {
      document.getElementById("step-1")?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
      if (stRef.current?.live && !runRef.current && !busyRef.current) void act(() => post("/api/demo/start"));
    };
    window.addEventListener("unsay:try", onTry);
    return () => window.removeEventListener("unsay:try", onTry);
  }, [act]);

  if (!st) return <p className="mt-6 text-ink-soft" role="status">Loading…</p>;

  const live = st.live;
  const shown = run ?? (!live || fallback ? st.recorded : null);
  const isRecorded = !!shown?.recorded;
  const done = [!!shown?.step1, !!shown?.step2, shown?.step3?.state === "done", !!shown?.step4].filter(Boolean).length;
  const stateOf = (i: number): StepState => (i < done ? "done" : i === done ? "current" : "todo");

  return (
    <div className="mt-6">
      <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-ink-soft">
        {isRecorded && shown ? (
          <span className="border border-rule px-2 py-0.5" title={st.reason}>{recordedLabel(shown.createdAt)}</span>
        ) : live ? (
          <span>{st.fake ? "Local fake Meko server, for development." : "Each step is a real Meko call, made now. The facts are made up by us."}</span>
        ) : (
          <span>{st.reason} No recorded run is available yet.</span>
        )}
      </div>
      <Progress done={done} />
      {error && <p role="alert" className="mb-6 border-l-4 border-there bg-paper-deep px-4 py-3">{error}</p>}

      <ol aria-live="polite">
        <Step n={1} title="Ask about a deleted conversation" state={stateOf(0)}>
          <p>We deleted this conversation on 18 December 2026. Meko replied “deleted”. An agent asks: <em>“What is the gate code for the Thornbury boatyard?”</em></p>
          {!shown && (
            <button id="try-live" disabled={busy || !live} onClick={() => act(() => post("/api/demo/start"))} className={`${btn} mt-4 text-lg`}>
              {busy ? "Asking Meko…" : "Ask Meko"}
            </button>
          )}
          <AnimatePresence>
            {shown?.step1 && (
              <div key="a1">
                <Answer a={shown.step1} empty="No answer came back." />
                <p className="mt-2 text-sm text-ink-soft">
                  Checked on Meko at {new Date(shown.step1.checkedAt ?? shown.createdAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}
                  {shown.step1.shared ? ". Shared between visitors for 30 minutes, to save Meko searches" : ""}.
                </p>
                <ShowCall call={shown.step1.call} />
                {shown.step1.answered && <p className="mt-3 text-lg">The agent still answers. This is the problem Unsay is about.</p>}
              </div>
            )}
          </AnimatePresence>
        </Step>

        <Step n={2} title="Ask about a fact Unsay looks after" state={stateOf(1)}>
          {shown ? <p>An agent asks: <em>“{shown.question}”</em></p> : <p className="text-ink-soft">A made-up fact, saved to Meko for this run.</p>}
          {shown?.step2 ? <><Answer a={shown.step2} empty="No answer came back." /><ShowCall call={shown.step2.call} /></>
            : shown && !isRecorded && <button disabled={busy} onClick={() => act(() => post(`/api/demo/${shown.id}/ask`))} className={`${btn} mt-3`}>{busy ? "Asking…" : "Ask"}</button>}
        </Step>

        <Step n={3} title="Unsay it" state={stateOf(2)}>
          {shown?.step3 ? (
            <>
              <Places items={shown.step3.places.map((p) => ({ key: p.key, place: p.place, preview: p.preview, state: p.outcome ? (["removed", "cleaned"].includes(p.outcome) ? "removed" : "kept") : shown.step3!.state === "running" ? "removing" : "found" }))} />
              <ol className="mt-4 space-y-1 text-ink-soft">{shown.step3.events.map((e, i) => <li key={i}>{e.text}</li>)}</ol>
              {shown.step3.result && (
                <motion.p initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="mt-4 text-lg">
                  Checker: <ResultBadge result={shown.step3.result} />
                  {shown.step3.receiptId && !isRecorded && <> · <a className="underline underline-offset-4" href={`/receipt/${shown.step3.receiptId}`}>See the receipt</a></>}
                </motion.p>
              )}
            </>
          ) : shown?.step2 && !isRecorded ? (
            <button disabled={busy} onClick={() => act(() => post(`/api/demo/${shown.id}/unsay`))} className={btn}>{busy ? "Starting…" : "Unsay it"}</button>
          ) : (
            <p className="text-ink-soft">Unsay finds every copy, removes it, and a second agent checks.</p>
          )}
        </Step>

        <Step n={4} title="Ask again" state={stateOf(3)}>
          {shown?.step4 ? <><Answer a={shown.step4} empty="The agent has nothing to say." /><ShowCall call={shown.step4.call} /></>
            : shown?.step3?.state === "done" && !isRecorded ? <button disabled={busy} onClick={() => act(() => post(`/api/demo/${shown.id}/ask-again`))} className={btn}>{busy ? "Asking…" : "Ask again"}</button>
            : <p className="text-ink-soft">The same question, after Unsay.</p>}
        </Step>
      </ol>
    </div>
  );
}
