"use client";
// Guided tour (BUILD_PROMPT 8): spotlight, next, back, skip; keyboard and phone friendly.
// Offered on first visit, never started on its own. Also at /?tour=1.
import { useEffect, useState } from "react";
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
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  driver({ showProgress: true, animate: !reduce, allowKeyboardControl: true, nextBtnText: "Next", prevBtnText: "Back", doneBtnText: "Done", steps: STEPS.map((s) => ({ element: s.element, popover: { title: s.title, description: s.description } })) }).drive();
  localStorage.setItem("unsay-tour-seen", "1");
}

export function TourOffer() {
  const [offer, setOffer] = useState(false);
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("tour") === "1") { startTour(); return; }
    if (!localStorage.getItem("unsay-tour-seen")) setOffer(true);
  }, []);
  if (!offer) return null;
  return (
    <p className="mt-6 flex flex-wrap items-center gap-3 border border-rule px-4 py-3">
      <span>New here?</span>
      <button className="underline underline-offset-4" onClick={() => { setOffer(false); startTour(); }}>Show me around</button>
      <button className="text-ink-soft underline underline-offset-4" onClick={() => { setOffer(false); localStorage.setItem("unsay-tour-seen", "1"); }}>No thanks</button>
    </p>
  );
}

export function TourButton() {
  return <button onClick={startTour} className="hover:text-ink">Show me around</button>;
}
