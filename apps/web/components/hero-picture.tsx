"use client";
// Home page picture: one sentence in three places. Delete strikes out Memory and Saved
// conversation, but Agent search stays lit. Then Unsay clears it. Plays once; Replay restarts.
// With reduced motion, a still version shows the state after Delete, with the outcome in words.
import { useEffect, useRef, useState } from "react";
import { motion, useReducedMotion } from "motion/react";

const SENTENCE = "The gate code for the boatyard is K7R-XW3P.";
const PLACES = ["Memory", "Saved conversation", "Agent search"] as const;

// 0: all three hold it · 1: Delete pressed · 2: two struck, search still lit · 3: Unsay pressed · 4: all clear
type Phase = 0 | 1 | 2 | 3 | 4;
const TIMES: [Phase, number][] = [[1, 1300], [2, 1800], [3, 4200], [4, 4800]];

const CAPTION: Record<Phase, string> = {
  0: "One sentence, saved in three places.",
  1: "Someone presses Delete.",
  2: "Memory and the saved conversation are deleted. Agent search still finds it.",
  3: "Unsay takes it back.",
  4: "Gone from all three. A second agent checked.",
};

function Card({ place, struck, lit, by = "Deleted" }: { place: string; struck: boolean; lit: boolean; by?: string }) {
  return (
    <div className={`border px-4 py-3 transition-colors duration-500 ${lit ? "border-there bg-there/5" : "border-rule bg-white/40"}`}>
      <p className={`text-xs uppercase tracking-widest ${lit ? "text-there" : "text-ink-soft"}`}>{place}</p>
      <p className="mt-1.5 font-display text-lg leading-snug">
        {/* The strike is a background line on an inline span, so it follows every wrapped line. */}
        <motion.span
          className="[box-decoration-break:clone] [-webkit-box-decoration-break:clone]"
          style={{ backgroundImage: "linear-gradient(var(--color-ink), var(--color-ink))", backgroundRepeat: "no-repeat", backgroundPosition: "0 58%" }}
          initial={false}
          animate={{ backgroundSize: struck ? "100% 2px" : "0% 2px", opacity: struck ? 0.45 : 1 }}
          transition={{ duration: 0.45, ease: "easeOut" }}
        >
          {struck && <span className="sr-only">Deleted: </span>}
          {SENTENCE}
        </motion.span>
      </p>
      <p className={`mt-1.5 text-sm ${lit ? "font-semibold text-there" : "text-ink-soft"}`}>
        {struck ? by : lit ? "Still found" : "Saved"}
      </p>
    </div>
  );
}

export function HeroPicture() {
  const reduce = useReducedMotion();
  const [phase, setPhase] = useState<Phase>(0);
  const [run, setRun] = useState(0);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);

  useEffect(() => {
    if (reduce) return;
    setPhase(0);
    timers.current = TIMES.map(([p, ms]) => setTimeout(() => setPhase(p), ms));
    return () => timers.current.forEach(clearTimeout);
  }, [run, reduce]);

  if (reduce) {
    return (
      <figure aria-labelledby="hero-pic-cap" className="space-y-3">
        <Card place={PLACES[0]} struck lit={false} />
        <Card place={PLACES[1]} struck lit={false} />
        <Card place={PLACES[2]} struck={false} lit />
        <figcaption id="hero-pic-cap" className="text-ink-soft">
          After Delete, Agent search still finds the sentence. Unsay clears it there too, then a second agent checks it's gone.
        </figcaption>
      </figure>
    );
  }

  const deleted = phase >= 2;
  const cleared = phase >= 4;
  return (
    <figure aria-labelledby="hero-pic-cap" className="space-y-3">
      <Card place={PLACES[0]} struck={deleted} lit={false} />
      <Card place={PLACES[1]} struck={deleted} lit={false} />
      <Card place={PLACES[2]} struck={cleared} lit={deleted && !cleared} by="Taken back by Unsay" />
      <div className="flex min-h-11 flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
        <figcaption id="hero-pic-cap" aria-live="polite" className="text-ink-soft">{CAPTION[phase]}</figcaption>
        <div className="flex shrink-0 items-center gap-2">
          <span aria-hidden className={`border px-2.5 py-1 text-sm transition-colors ${phase === 1 ? "border-ink bg-ink text-paper" : "border-rule text-ink-soft"}`}>Delete</span>
          <span aria-hidden className={`border px-2.5 py-1 text-sm transition-colors ${phase === 3 ? "border-ink bg-ink text-paper" : "border-rule text-ink-soft"}`}>Unsay</span>
          {cleared && (
            <button onClick={() => setRun((r) => r + 1)} className="min-h-11 px-2 text-sm underline underline-offset-4 hover:text-ink">
              Replay
            </button>
          )}
        </div>
      </div>
    </figure>
  );
}
