"use client";
import { useState } from "react";
import { verifyInBrowser } from "@/lib/verify-browser.ts";
import { resultWords } from "@/components/result.tsx";

export function VerifyForm() {
  const [text, setText] = useState("");
  const [out, setOut] = useState<string | null>(null);

  async function check(raw: string) {
    try {
      const r = JSON.parse(raw);
      const key = await (await fetch("/.well-known/unsay-key.json")).json();
      const v = await verifyInBrowser(r, key);
      setOut(v.problems.length === 0
        ? `Verified. Result: ${resultWords(r.result)}. The signature is valid and every result follows from the recorded checks.`
        : `Not verified: ${v.problems.join("; ")}.`);
    } catch {
      setOut("That is not a receipt file.");
    }
  }

  return (
    <div className="mt-8 space-y-4">
      <label className="block">
        <span className="block">Choose a receipt file</span>
        <input type="file" accept="application/json,.json" className="mt-2" onChange={async (e) => { const f = e.target.files?.[0]; if (f) { const t = await f.text(); setText(t); await check(t); } }} />
      </label>
      <label className="block">
        <span className="block">Or paste it</span>
        <textarea value={text} onChange={(e) => setText(e.target.value)} rows={6} spellCheck={false} className="mt-2 w-full border border-rule bg-white/60 px-3 py-2 font-mono text-sm" />
      </label>
      <button onClick={() => check(text)} className="bg-ink px-5 py-2 text-paper">Verify</button>
      {out && <p role="status" className="border-l-4 border-ink bg-paper-deep px-4 py-3">{out}</p>}
    </div>
  );
}
