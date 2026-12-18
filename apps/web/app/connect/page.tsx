import { Suspense } from "react";
import { ConnectPanel } from "./panel.tsx";

export const metadata = { title: "Your datapack · Unsay" };

export default function ConnectPage() {
  return (
    <section className="max-w-2xl pt-6">
      <h1 className="font-display text-4xl tracking-tight sm:text-5xl">Use it on your own datapack</h1>
      <p className="mt-4 text-lg text-ink-soft">
        Connecting and looking only reads. Nothing is removed until you have seen every copy and confirmed.
      </p>
      <Suspense fallback={<p className="mt-10 text-ink-soft">Loading…</p>}>
        <ConnectPanel />
      </Suspense>
    </section>
  );
}
