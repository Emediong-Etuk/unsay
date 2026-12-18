import { Suspense } from "react";
import { ScanFlow } from "./flow.tsx";

export const metadata = { title: "Take something back · Unsay" };

export default function ScanPage() {
  return (
    <section className="pt-6">
      <h1 className="font-display text-4xl tracking-tight sm:text-5xl">Take something back</h1>
      <Suspense fallback={<p className="mt-8 text-ink-soft">Loading…</p>}><ScanFlow /></Suspense>
    </section>
  );
}
