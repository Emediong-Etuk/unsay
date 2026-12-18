import { RESULT_WORDS } from "@unsay/core";

export default function Home() {
  return (
    <section className="pt-10">
      <h1 className="font-display text-5xl leading-[1.05] tracking-tight sm:text-7xl">Deleted is not gone.</h1>
      <p className="mt-6 max-w-xl text-lg text-ink-soft">Unsay finds every copy of a fact your agents remember, removes it by a route that works, and proves it.</p>
      <p className="mt-4 text-sm text-ink-soft">Results: {Object.values(RESULT_WORDS).join(" · ")}</p>
    </section>
  );
}
