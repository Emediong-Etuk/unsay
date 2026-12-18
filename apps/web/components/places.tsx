"use client";
// The one picture: one sentence sitting in several places. When it is taken back, each copy
// is struck through and fades, and the places stay on screen, empty.
import { AnimatePresence, motion, useReducedMotion } from "motion/react";

export type Place = { key: string; place: string; preview: string; state: "found" | "removing" | "removed" | "kept"; note?: string };

export function Places({ items }: { items: Place[] }) {
  const reduce = useReducedMotion();
  return (
    <ol className="grid gap-3 sm:grid-cols-2" aria-live="polite">
      <AnimatePresence initial={!reduce}>
        {items.map((p, i) => (
          <motion.li
            key={p.key}
            initial={reduce ? false : { opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.3, delay: reduce ? 0 : Math.min(i, 8) * 0.05 }}
            className="border border-rule bg-white/40 px-4 py-3"
          >
            <p className="text-xs uppercase tracking-widest text-ink-soft">{p.place}</p>
            <p className="relative mt-2 break-words">
              <motion.span
                animate={{ opacity: p.state === "removed" ? 0.25 : 1 }}
                transition={{ duration: reduce ? 0 : 0.35 }}
                className={p.state === "removed" ? "line-through decoration-2" : ""}
              >
                {p.preview}
              </motion.span>
            </p>
            <p className="mt-2 text-sm text-ink-soft">
              {p.state === "found" && "Found"}
              {p.state === "removing" && "Removing…"}
              {p.state === "removed" && "Taken back"}
              {p.state === "kept" && "Still here"}
              {p.note ? ` · ${p.note}` : ""}
            </p>
          </motion.li>
        ))}
      </AnimatePresence>
    </ol>
  );
}
