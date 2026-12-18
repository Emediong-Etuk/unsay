// Property tests for the matcher: 10,000 generated cases each for "must match" and
// "must not match". Counts of missed and false matches are printed and must be zero.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as fc from "fast-check";
import { Matcher, fold } from "../src/matcher.ts";

const RUNS = 10_000;
const ALNUM = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789".split("");
const word = fc.array(fc.constantFrom(...ALNUM), { minLength: 4, maxLength: 16 }).map((a) => a.join(""));
const filler = fc.string({ maxLength: 40 }).map((s) => s.replace(/[\\%+]/g, " "));

const FULLWIDTH = (c: string) => (/[!-~]/.test(c) ? String.fromCharCode(c.charCodeAt(0) + 0xfee0) : c);
const CYRILLIC: Record<string, string> = { a: "а", e: "е", o: "о", p: "р", c: "с", x: "х", y: "у", A: "А", B: "В", E: "Е", K: "К", M: "М", H: "Н", O: "О", P: "Р", C: "С", T: "Т", X: "Х" };
const ZW = ["\u200B", "\u200C", "\u200D", "\u2060", "\uFEFF", "\u00AD"];
const DASHES = ["-", "–", "—", "−", "‐"];

type Variant = (w: string, r: number[]) => string;
const at = (r: number[], i: number) => r[i % r.length]!;
const VARIANTS: Record<string, Variant> = {
  same: (w) => w,
  upper: (w) => w.toUpperCase(),
  lower: (w) => w.toLowerCase(),
  spaces: (w, r) => [...w].map((c, i) => (at(r, i) % 3 === 0 ? c + " " : c)).join(""),
  dashes: (w, r) => [...w].map((c, i) => (at(r, i) % 4 === 0 ? c + DASHES[at(r, i + 1) % DASHES.length] : c)).join(""),
  newline: (w, r) => { const k = 1 + (at(r, 0) % (w.length - 1)); return w.slice(0, k) + "\n" + w.slice(k); },
  crlf_dash: (w, r) => { const k = 1 + (at(r, 1) % (w.length - 1)); return w.slice(0, k) + "-\r\n" + w.slice(k); },
  fullwidth: (w) => [...w].map(FULLWIDTH).join(""),
  cyrillic: (w) => [...w].map((c) => CYRILLIC[c] ?? c).join(""),
  zero_width: (w, r) => [...w].map((c, i) => (at(r, i) % 2 === 0 ? c + ZW[at(r, i + 2) % ZW.length] : c)).join(""),
  json_escape: (w, r) => [...w].map((c, i) => (at(r, i) % 2 === 0 ? "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0") : c)).join(""),
  url_encode: (w, r) => [...w].map((c, i) => (at(r, i) % 2 === 0 ? "%" + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0") : c)).join(""),
  mixed: (w, r) => VARIANTS["cyrillic"]!(VARIANTS["spaces"]!(VARIANTS["upper"]!(w, r), r), r),
};

test(`matcher finds every transformed copy (${RUNS} cases)`, () => {
  let missed = 0;
  const missedBy: Record<string, number> = {};
  const used: Record<string, number> = {};
  fc.assert(
    fc.property(word, filler, filler, fc.constantFrom(...Object.keys(VARIANTS)), fc.array(fc.nat(1000), { minLength: 4, maxLength: 20 }), (w, before, after, v, r) => {
      const text = `${before} ${VARIANTS[v]!(w, r)} ${after}`;
      used[v] = (used[v] ?? 0) + 1;
      if (!new Matcher(w).test(text)) {
        missed++;
        missedBy[v] = (missedBy[v] ?? 0) + 1;
      }
    }),
    { numRuns: RUNS, seed: 20261218 },
  );
  console.log(`matcher property: ${RUNS} cases, missed ${missed}`, JSON.stringify({ missedBy, used }));
  assert.equal(missed, 0);
});

// Near misses: the words with one character changed, or one character short, put through
// the same transformations and placed in filler text.
const nearMiss = fc.tuple(word, fc.nat(100), fc.constantFrom(...ALNUM), fc.boolean()).map(([w, i, c, drop]) => {
  const k = i % w.length;
  if (drop) return { w, miss: w.slice(0, k) + w.slice(k + 1) };
  return { w, miss: w.slice(0, k) + c + w.slice(k + 1) };
});

test(`matcher reports no false matches on near misses (${RUNS} cases)`, () => {
  let falseMatches = 0;
  let skipped = 0;
  let checked = 0;
  fc.assert(
    fc.property(nearMiss, filler, filler, fc.constantFrom(...Object.keys(VARIANTS)), fc.array(fc.nat(1000), { minLength: 4, maxLength: 20 }), ({ w, miss }, before, after, v, r) => {
      const text = `${before} ${VARIANTS[v]!(miss, r)} ${after}`;
      // Skip cases that really contain the words after folding (e.g. the change was case only).
      const decodedHasIt = [text, text.replace(/\\u([0-9a-f]{4})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))), decodeURIComponentSafe(text)]
        .some((t) => fold(t).folded.includes(fold(w).folded));
      if (decodedHasIt) { skipped++; return; }
      checked++;
      if (new Matcher(w).test(text)) falseMatches++;
    }),
    { numRuns: RUNS, seed: 20261219 },
  );
  console.log(`matcher property: ${RUNS} near-miss cases, checked ${checked}, false matches ${falseMatches}, skipped as true copies ${skipped}`);
  assert.equal(falseMatches, 0);
});

function decodeURIComponentSafe(s: string): string {
  return s.replace(/\+/g, " ").replace(/(%[0-9a-fA-F]{2})+/g, (m) => { try { return decodeURIComponent(m); } catch { return m; } });
}
