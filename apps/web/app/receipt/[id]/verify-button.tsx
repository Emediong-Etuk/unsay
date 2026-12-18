"use client";
import { useState } from "react";
import { verifyInBrowser } from "@/lib/verify-browser.ts";
import type { BrowserVerification } from "@/lib/verify-browser.ts";

export function VerifyButton({ receipt }: { receipt: Record<string, unknown> }) {
  const [v, setV] = useState<BrowserVerification | null>(null);
  async function run() {
    const key = await (await fetch("/.well-known/unsay-key.json")).json();
    setV(await verifyInBrowser(receipt as never, key));
  }
  return (
    <div>
      <button onClick={run} className="border border-ink px-4 py-2 hover:bg-ink hover:text-paper">Verify this receipt</button>
      {v && (
        <p role="status" className="mt-3">
          {v.problems.length === 0 ? "Verified in your browser: the signature is valid and every result follows from the recorded checks." : `Not verified: ${v.problems.join("; ")}.`}
        </p>
      )}
    </div>
  );
}
