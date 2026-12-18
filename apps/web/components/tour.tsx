"use client";
// Guided tour (BUILD_PROMPT 8): spotlight, next, back, skip; keyboard and phone friendly.
// Never started on its own: a small link on the home page, the menu, or /?tour=1.
import { useEffect } from "react";
import { driver } from "driver.js";
import "driver.js/dist/driver.css";

const STEPS = [
  { element: "#tour-ask", title: "Ask", description: "An agent asks Meko about a fact. It answers." },
  { element: "#tour-delete", title: "Delete", description: "Someone deletes the conversation. Meko replies “deleted”." },
  { element: "#tour-ask-again", title: "Ask again", description: "The agent still answers: the text is still in Meko's search index." },
  { element: "#tour-unsay", title: "Unsay", description: "Unsay finds every copy and removes it by a route that works. A separate Checker tries to get it back." },
  { element: "#tour-receipt", title: "Receipt", description: "A signed receipt says what was done and what could still be found. Anyone can verify it." },
  { element: "#tour-why", title: "Why", description: "Every decision is explained in plain words, from what we measured." },
];

export function startTour() {
  if (!document.querySelector(STEPS[0]!.element)) { window.location.href = "/?tour=1"; return; }
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  driver({ showProgress: true, animate: !reduce, allowKeyboardControl: true, nextBtnText: "Next", prevBtnText: "Back", doneBtnText: "Done", steps: STEPS.map((s) => ({ element: s.element, popover: { title: s.title, description: s.description } })) }).drive();
}

/** Small link under the home page buttons; also starts the tour for /?tour=1. */
export function TourLink() {
  useEffect(() => { if (new URLSearchParams(window.location.search).get("tour") === "1") startTour(); }, []);
  return (
    <button onClick={startTour} className="min-h-11 text-sm text-ink-soft underline underline-offset-4 hover:text-ink">
      New here? Take the one-minute tour
    </button>
  );
}

export function TourButton() {
  return <button onClick={startTour} className="hover:text-ink">Show me around</button>;
}
