// Matching the words to take back, without storing them (BUILD_PROMPT 6.2).
//
// Both sides are normalised the same way: Unicode NFKC, common look-alike letters folded
// to Latin, lower case, zero-width characters removed. Matching is done with spaces and
// dashes removed, so "QW7-RT4M", "qw7 rt4m" and "QW7-\nRT4M" all match. Text is also
// checked after JSON and URL decoding. Every match is mapped back to the original
// characters, so a preview can hide exactly those characters.

export const MIN_LENGTH = 4;
export const MAX_COPIES = 25;

const ZERO_WIDTH = /[\u200B-\u200F\u2060-\u2064\uFEFF\u00AD\u180E]/u;
// Spaces and dashes are ignored when matching.
const IGNORED = /[\s\-\u2010-\u2015\u2212\uFE58\uFE63\uFF0D]/u;

// Cyrillic and Greek letters that look like Latin ones. NFKC does not fold these.
const LOOKALIKES: Record<string, string> = {
  "а": "a", "в": "b", "е": "e", "к": "k", "м": "m", "н": "h", "о": "o", "р": "p", "с": "c", "т": "t",
  "у": "y", "х": "x", "ѕ": "s", "і": "i", "ј": "j", "ԁ": "d", "ԛ": "q", "ԝ": "w", "ӏ": "l",
  "А": "a", "В": "b", "Е": "e", "К": "k", "М": "m", "Н": "h", "О": "o", "Р": "p", "С": "c", "Т": "t",
  "У": "y", "Х": "x", "Ѕ": "s", "І": "i", "Ј": "j",
  "α": "a", "ο": "o", "ρ": "p", "ν": "v", "ι": "i", "κ": "k", "τ": "t", "υ": "u", "χ": "x",
  "Α": "a", "Β": "b", "Ε": "e", "Ζ": "z", "Η": "h", "Ι": "i", "Κ": "k", "Μ": "m", "Ν": "n", "Ο": "o",
  "Ρ": "p", "Τ": "t", "Υ": "y", "Χ": "x",
};

const segmenter = new Intl.Segmenter("en", { granularity: "grapheme" });

function foldGrapheme(g: string): string {
  let out = "";
  for (const ch of g.normalize("NFKC")) {
    if (ZERO_WIDTH.test(ch) || IGNORED.test(ch)) continue;
    out += (LOOKALIKES[ch] ?? ch).toLowerCase();
  }
  return out;
}

/** Folded text plus, for each folded character, the [start, end) of its source grapheme. */
export function fold(text: string): { folded: string; from: number[]; to: number[] } {
  let folded = "";
  const from: number[] = [];
  const to: number[] = [];
  for (const { segment, index } of segmenter.segment(text)) {
    const f = foldGrapheme(segment);
    for (const ch of f) {
      folded += ch;
      from.push(index);
      to.push(index + segment.length);
    }
  }
  return { folded, from, to };
}

/** Normalise for display or comparison: NFKC, look-alikes, lower case, no zero-width, collapsed spaces. */
export function normalise(text: string): string {
  let out = "";
  for (const { segment } of segmenter.segment(text)) {
    for (const ch of segment.normalize("NFKC")) {
      if (ZERO_WIDTH.test(ch)) continue;
      out += (LOOKALIKES[ch] ?? ch).toLowerCase();
    }
  }
  return out.replace(/\s+/gu, " ").trim();
}

export function jsonUnescape(text: string): string {
  return text.replace(/\\(u[0-9a-fA-F]{4}|["\\/bfnrt])/g, (_, e: string) => {
    if (e[0] === "u") return String.fromCharCode(parseInt(e.slice(1), 16));
    return ({ '"': '"', "\\": "\\", "/": "/", b: "\b", f: "\f", n: "\n", r: "\r", t: "\t" } as Record<string, string>)[e] ?? e;
  });
}

export function urlDecode(text: string): string {
  return text.replace(/\+/g, " ").replace(/(%[0-9a-fA-F]{2})+/g, (m) => {
    try {
      return decodeURIComponent(m);
    } catch {
      return m;
    }
  });
}

/** The text plus its JSON- and URL-decoded forms (each decoding applied up to twice). */
export function decodedForms(text: string): string[] {
  const forms = new Set<string>([text]);
  for (let round = 0; round < 2; round++) {
    for (const f of [...forms]) {
      if (f.includes("\\")) forms.add(jsonUnescape(f));
      if (f.includes("%") || f.includes("+")) forms.add(urlDecode(f));
    }
  }
  return [...forms];
}

export type Span = { start: number; end: number };

export class WordsTooShort extends Error {
  constructor() {
    super(`The words must be at least ${MIN_LENGTH} characters long, not counting spaces and dashes.`);
  }
}

export class Matcher {
  readonly #needle: string;

  constructor(words: string) {
    const needle = fold(words).folded;
    if (needle.length < MIN_LENGTH) throw new WordsTooShort();
    this.#needle = needle;
  }

  /** Length of the folded words, for fingerprint windows. Not the words. */
  get foldedLength(): number {
    return this.#needle.length;
  }

  /** Where the words occur in the original text (not decoded). */
  spans(text: string): Span[] {
    const { folded, from, to } = fold(text);
    const spans: Span[] = [];
    let i = folded.indexOf(this.#needle);
    while (i !== -1) {
      spans.push({ start: from[i]!, end: to[i + this.#needle.length - 1]! });
      i = folded.indexOf(this.#needle, i + 1);
    }
    return spans;
  }

  /** True if the words occur in the text, directly or after JSON or URL decoding. */
  test(text: string): boolean {
    return decodedForms(text).some((f) => fold(f).folded.includes(this.#needle));
  }

  /** Any value: strings, numbers and nested objects are all searched. */
  testValue(value: unknown): boolean {
    if (value === null || value === undefined) return false;
    const text = typeof value === "string" ? value : JSON.stringify(value);
    return text !== undefined && this.test(text);
  }

  /** A preview with the words hidden. If they occur only in encoded form, the whole text is hidden. */
  mask(text: string, mark = "•••"): string {
    const spans = this.spans(text);
    if (spans.length === 0) return this.test(text) ? "[hidden: contains the words in encoded form]" : text;
    let out = "";
    let at = 0;
    for (const s of mergeSpans(spans)) {
      out += text.slice(at, s.start) + mark;
      at = s.end;
    }
    return out + text.slice(at);
  }
}

function mergeSpans(spans: Span[]): Span[] {
  const sorted = [...spans].sort((a, b) => a.start - b.start);
  const out: Span[] = [];
  for (const s of sorted) {
    const last = out[out.length - 1];
    if (last && s.start <= last.end) last.end = Math.max(last.end, s.end);
    else out.push({ ...s });
  }
  return out;
}

/** Does the text look like a key, token or password? Then: "Change this key first." */
export function looksLikeSecret(words: string): boolean {
  const w = words.trim();
  if (/^(sk|pk|rk)_(live|test)_[A-Za-z0-9]{8,}/.test(w)) return true;
  if (/^(mko_tkn_|ghp_|gho_|github_pat_|xox[abpr]-|AKIA|ASIA|AIza|ya29\.|eyJ)[A-Za-z0-9_\-.]{8,}/.test(w)) return true;
  if (/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(w)) return true;
  if (/(password|passwd|secret|token|api[_ -]?key)\s*[:=]/i.test(w)) return true;
  // Long, no spaces, mixed letters and digits: likely a key.
  if (!/\s/.test(w) && w.length >= 20 && /[A-Za-z]/.test(w) && /\d/.test(w)) return true;
  return false;
}
