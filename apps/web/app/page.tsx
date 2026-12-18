import { Demo } from "./demo.tsx";
import { TourOffer } from "@/components/tour.tsx";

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
      <section className="pt-8">
        <h1 className="font-display text-5xl leading-[1.02] tracking-tight sm:text-7xl">Deleted is not gone.</h1>
        <p className="mt-6 max-w-2xl text-xl text-ink-soft">
          Your agents share a Meko datapack. Someone deletes a fact, sees “deleted”, and moves on. Agents keep finding it.
          Unsay finds every copy, removes it by a route that works, and proves it with a signed receipt.
        </p>
        <TourOffer />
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
