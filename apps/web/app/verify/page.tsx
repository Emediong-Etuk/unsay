import { VerifyForm } from "./form.tsx";

export const metadata = { title: "Verify a receipt · Unsay" };

export default function VerifyPage() {
  return (
    <section className="max-w-2xl pt-6">
      <h1 className="font-display text-4xl tracking-tight sm:text-5xl">Verify a receipt</h1>
      <p className="mt-4 text-lg text-ink-soft">Checked here in your browser: the signature, and that every result follows from the recorded checks. Nothing is sent anywhere.</p>
      <VerifyForm />
      <p className="mt-10 text-ink-soft">Or offline, with no packages and no network: <code className="text-ink">node scripts/verify.mjs receipt.json</code></p>
    </section>
  );
}
