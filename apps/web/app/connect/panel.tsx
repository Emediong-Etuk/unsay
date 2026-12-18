"use client";
import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";

type Me =
  | { connected: false }
  | { connected: true; kind: "oauth" | "key"; error?: string; datapacks?: { id: string; name: string; role: string }[] };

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
          <p className="text-sm uppercase tracking-widest text-ink-soft">Connected {me.kind === "oauth" ? "with Meko sign-in" : "with an API key"}</p>
          {me.error && <p role="alert" className="mt-3">Meko answered: {me.error}</p>}
          <h2 className="mt-6 font-display text-2xl">Pick a datapack</h2>
          <ul className="mt-4 divide-y divide-rule border-y border-rule">
            {(me.datapacks ?? []).map((d) => (
              <li key={d.id}>
                <a className="flex items-baseline justify-between gap-4 py-4 hover:bg-paper-deep focus-visible:bg-paper-deep" href={`/scan?dp=${encodeURIComponent(d.id)}`}>
                  <span className="text-lg">{d.name}</span>
                  <span className="text-sm text-ink-soft">{d.role === "owner" ? "You own it" : d.role || "Shared with you"}</span>
                </a>
              </li>
            ))}
          </ul>
          <button onClick={disconnect} className="mt-8 text-ink-soft underline underline-offset-4 hover:text-ink">Disconnect</button>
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
