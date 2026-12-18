import { Demo } from "./demo.tsx";
import { HeroPicture } from "@/components/hero-picture.tsx";
import { TryButton } from "@/components/try-button.tsx";
import { TourLink } from "@/components/tour.tsx";

const HOW = [
  { id: "tour-ask", title: "Ask", text: "An agent asks about a fact. Meko answers." },
  { id: "tour-delete", title: "Delete", text: "Someone deletes it. Meko replies “deleted”." },
  { id: "tour-ask-again", title: "Ask again", text: "The agent still answers." },
  { id: "tour-unsay", title: "Unsay", text: "Every copy is found and removed by a route that works." },
  { id: "tour-receipt", title: "Receipt", text: "A signed receipt anyone can verify." },
  { id: "tour-why", title: "Why", text: "Every decision in plain words." },
];

export default function Home() {
  return (
    <>
      <section className="grid items-center gap-10 pt-6 lg:grid-cols-[1.1fr_1fr] lg:gap-14 lg:pt-12">
        <div>
          <h1 className="font-display text-5xl leading-[1.02] tracking-tight sm:text-7xl">Deleted is not gone.</h1>
          <p className="mt-6 max-w-xl text-xl text-ink-soft">
            You delete something from your AI agents' memory. They can still find it. Unsay takes it back, then sends another agent to check it's gone.
          </p>
          <div className="mt-7 border-l-4 border-there pl-4">
            {/* T1, evidence/phase0/PHASE0_REPORT.md: 20 of 20 still returned. */}
            <p className="font-display text-2xl leading-snug">We deleted 20 facts from memory. Another agent could still read all 20.</p>
            <p className="mt-1 text-sm text-ink-soft">Tested on Meko Cloud, 18 December 2026</p>
          </div>
          <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-3">
            <TryButton />
            <a href="/connect" className="min-h-11 py-2 text-lg underline underline-offset-4 hover:text-ink-soft">Use it on your datapack</a>
          </div>
          <div className="mt-2"><TourLink /></div>
        </div>
        <HeroPicture />
      </section>
      <section id="demo" aria-labelledby="demo-h" className="mt-20 scroll-mt-6 border-t border-rule pt-10">
        <h2 id="demo-h" className="font-display text-3xl">Try it: four steps on Meko</h2>
        <Demo />
      </section>
      <section aria-labelledby="how" className="mt-20 border-t border-rule pt-10">
        <h2 id="how" className="font-display text-3xl">How it works</h2>
        <ol className="mt-6 grid gap-4 sm:grid-cols-3">
          {HOW.map((h, i) => (
            <li key={h.id} id={h.id} className="border border-rule px-4 py-4">
              <p className="text-sm text-ink-soft">{i + 1}</p>
              <h3 className="font-display text-xl">{h.id === "tour-why" ? <a className="underline underline-offset-4" href="/why">{h.title}</a> : h.title}</h3>
              <p className="mt-1 text-ink-soft">{h.text}</p>
            </li>
          ))}
        </ol>
      </section>
      <section className="mt-20 grid gap-10 border-t border-rule pt-10 sm:grid-cols-3">
        <div>
          <h2 className="font-display text-2xl">Your own datapack</h2>
          <p className="mt-2 text-ink-soft">Sign in with Meko, say what to take back, and see every copy before anything is removed.</p>
          <a className="mt-3 inline-block underline underline-offset-4" href="/connect">Start</a>
        </div>
        <div>
          <h2 className="font-display text-2xl">Why it does what it does</h2>
          <p className="mt-2 text-ink-soft">Every decision, in plain words.</p>
          <a className="mt-3 inline-block underline underline-offset-4" href="/why">Read</a>
        </div>
        <div>
          <h2 className="font-display text-2xl">Check a receipt</h2>
          <p className="mt-2 text-ink-soft">The signature and every result, checked in your browser or offline.</p>
          <a className="mt-3 inline-block underline underline-offset-4" href="/verify">Verify</a>
        </div>
      </section>
    </>
  );
}
