"use client";
import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";

type Me =
  | { connected: false }
  | { connected: true; kind: "oauth" | "key"; email?: string | null; error?: string; datapacks?: Dp[] };
type Hint = { kind: "quick" | "quick_or_move" | "cant_fix" | "check_only" | "unknown"; label: string; reason: string };
type Dp = { id: string; name: string; role: string; hint: Hint };

const HINT_STYLE: Record<Hint["kind"], string> = {
  quick: "border-gone text-gone",
  quick_or_move: "border-ink-soft text-ink",
  cant_fix: "border-there text-there",
  check_only: "border-rule text-ink-soft",
  unknown: "border-rule text-ink-soft",
};

export function ConnectPanel() {
  const params = useSearchParams();
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState<string | null>(params.get("error"));
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);

  const load = () => fetch("/api/me").then((r) => r.json()).then(setMe).catch(() => setError("Could not reach the Unsay server."));
  useEffect(() => { void load(); }, []);

  async function useKey(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const res = await fetch("/api/connect/key", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ apiKey: key }) });
    setKey("");
    setBusy(false);
    if (!res.ok) { setError((await res.json().catch(() => ({}))).error ?? "That did not work."); return; }
    await load();
  }

  async function disconnect() {
    await fetch("/api/disconnect", { method: "POST" });
    setMe({ connected: false });
  }

  if (!me) return <p className="mt-10 text-ink-soft" role="status">Checking your connection…</p>;

  return (
    <div className="mt-10 space-y-8">
      {error && <p role="alert" className="border-l-4 border-there bg-paper-deep px-4 py-3">{error}</p>}

      {me.connected ? (
        <div>
          <div className="flex flex-wrap items-center justify-between gap-4 border border-rule bg-white/40 px-4 py-3">
            <p>
              <span className="block text-sm text-ink-soft">Signed in {me.kind === "oauth" ? "with Meko" : "with an API key"}</span>
              <span className="text-lg break-all">{me.email ?? "Your Meko account"}</span>
            </p>
            <button onClick={disconnect} className="min-h-11 border border-ink px-4 py-2 transition-colors hover:bg-ink hover:text-paper">Disconnect</button>
          </div>
          {me.error && <p role="alert" className="mt-3">Meko answered: {me.error}</p>}
          <h2 className="mt-10 font-display text-2xl">Pick a datapack</h2>
          <p className="mt-1 text-ink-soft">What each one needs, from its settings. Nothing is searched until you pick one.</p>
          <ul className="mt-4 space-y-3">
            {(me.datapacks ?? []).map((d) => (
              <li key={d.id}>
                <a
                  className="group flex items-center gap-4 border border-rule bg-white/40 px-4 py-4 transition-colors hover:border-ink hover:bg-white/80 focus-visible:border-ink"
                  href={`/scan?dp=${encodeURIComponent(d.id)}`}
                >
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span className="font-display text-lg break-words sm:text-xl">{d.name}</span>
                      <span className={`border px-2 py-0.5 text-sm ${HINT_STYLE[d.hint.kind]}`}>{d.hint.label}</span>
                    </span>
                    <span className="mt-1 block text-ink-soft">{d.hint.reason}</span>
                    <span className="mt-1 block text-sm text-ink-soft">{d.role === "owner" ? "You own it" : `Shared with you as ${d.role || "a member"}`}</span>
                  </span>
                  <span aria-hidden className="text-2xl text-ink-soft transition-transform group-hover:translate-x-1 group-hover:text-ink">→</span>
                </a>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <>
          <div>
            <a href="/api/auth/start" className="inline-block bg-ink px-6 py-3 text-lg text-paper hover:bg-ink-soft">Sign in with Meko</a>
            <p className="mt-3 text-sm text-ink-soft">You approve access on Meko's own page. Unsay keeps the sign-in for 30 minutes, encrypted, in this browser only.</p>
          </div>
          <details className="border-t border-rule pt-6">
            <summary className="cursor-pointer text-ink-soft hover:text-ink">Use an API key instead</summary>
            <form onSubmit={useKey} className="mt-4 space-y-3">
              <label className="block">
                <span className="block text-sm">Meko API key</span>
                <input
                  type="password" autoComplete="off" spellCheck={false} required value={key} onChange={(e) => setKey(e.target.value)}
                  className="mt-1 w-full border border-rule bg-white/60 px-3 py-2 font-mono text-sm"
                />
              </label>
              <div className="space-y-2 text-sm text-ink-soft">
                <p><strong className="text-ink">We recommend Meko sign-in instead.</strong> A Meko API key can reach every datapack in your account and lasts a year.</p>
                <p>To make one: in the Meko portal, open Settings &gt; API Keys and choose “Generate API key”. <a className="underline underline-offset-4" href="https://docs.mekodata.ai/use-meko/api-keys/" target="_blank" rel="noopener noreferrer">Meko's guide to API keys</a>.</p>
                <p>Unsay keeps it for 30 minutes, encrypted, in this browser only, never in a database or log. Disconnect forgets it at once. <strong className="text-ink">When you finish, revoke the key in Meko.</strong></p>
              </div>
              <button disabled={busy} className="bg-ink px-5 py-2 text-paper disabled:opacity-60">{busy ? "Checking…" : "Connect"}</button>
            </form>
          </details>
        </>
      )}
    </div>
  );
}
