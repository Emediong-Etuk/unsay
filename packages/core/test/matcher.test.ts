import { test } from "node:test";
import assert from "node:assert/strict";
import { Matcher, WordsTooShort, looksLikeSecret, normalise, fold } from "../src/matcher.ts";

const W = "QW7-RT4M";

test("matches exact, case, spaces and dashes", () => {
  const m = new Matcher(W);
  for (const t of ["code QW7-RT4M.", "qw7-rt4m", "QW7 RT4M", "QW7RT4M", "Q W 7 - R T 4 M", "QW7–RT4M", "QW7—RT4M", "QW7−RT4M"]) {
    assert.equal(m.test(t), true, t);
  }
});

test("matches words split across lines", () => {
  const m = new Matcher(W);
  assert.equal(m.test("the code is QW7-\nRT4M ok"), true);
  assert.equal(m.test("QW7\r\n-RT4M"), true);
});

test("matches Unicode look-alikes: full-width, Cyrillic, Greek, zero-width", () => {
  const m = new Matcher(W);
  assert.equal(m.test("ＱＷ７－ＲＴ４Ｍ"), true, "full-width (NFKC)");
  assert.equal(m.test("QW7-RТ4М"), true, "Cyrillic Т and М");
  assert.equal(m.test("QW7-RΤ4Μ"), true, "Greek Tau and Mu");
  assert.equal(m.test("QW7\u200B-RT\u200D4M"), true, "zero-width characters");
  assert.equal(m.test("Q\u00ADW7-RT4M"), true, "soft hyphen");
});

test("matches after JSON and URL decoding", () => {
  const m = new Matcher(W);
  assert.equal(m.test('{"text":"\\u0051W7-RT4M"}'), true, "JSON \\u escape");
  assert.equal(m.test("q=QW7%2DRT4M"), true, "URL encoded dash");
  assert.equal(m.test("q=%51%57%37-RT4M"), true, "URL encoded letters");
  assert.equal(m.test("q=QW7+RT4M"), true, "plus as space");
  assert.equal(m.test('"\\u0051W7%2DRT4M"'), true, "JSON then URL");
  assert.equal(m.testValue({ a: [1, { b: "xx QW7-RT4M" }] }), true, "nested object");
});

test("does not match different text", () => {
  const m = new Matcher(W);
  for (const t of ["QW7-RT4", "QW7-RT4N", "WQ7-RT4M", "", "the code is secret", "QW7 R T 4"]) assert.equal(m.test(t), false, t);
  assert.equal(m.testValue(null), false);
});

test("refuses words shorter than 4 characters", () => {
  assert.throws(() => new Matcher("abc"), WordsTooShort);
  assert.throws(() => new Matcher(" a-b-c "), WordsTooShort);
  assert.doesNotThrow(() => new Matcher("abcd"));
});

test("masks exactly the matching characters", () => {
  const m = new Matcher(W);
  assert.equal(m.mask("The code is QW7-RT4M, ok."), "The code is •••, ok.");
  assert.equal(m.mask("a qw7 rt4m b QW7-\nRT4M c"), "a ••• b ••• c");
  assert.equal(m.mask("ＱＷ７－ＲＴ４Ｍ!"), "•••!");
  assert.equal(m.mask("nothing here"), "nothing here");
  assert.equal(m.mask("QW7%2DRT4M"), "[hidden: contains the words in encoded form]");
  const spans = m.spans("xx QW7-RT4M yy");
  assert.deepEqual(spans, [{ start: 3, end: 11 }]);
});

test("mask keeps combining characters around a match intact", () => {
  const m = new Matcher("cafe1234");
  assert.equal(m.mask("é cafe1234 é"), "é ••• é");
});

test("normalise and fold", () => {
  assert.equal(normalise("  Ｈello\u200B   World\n"), "hello world");
  assert.equal(fold("A-b c").folded, "abc");
});

test("looksLikeSecret", () => {
  for (const s of ["sk_live_abcdefgh12345678", "mko_tkn_abcdef123456", "ghp_ABCDEFGHIJKLMNOP1234", "AKIAABCDEFGHIJKL1234", "password: hunter22", "eyJhbGciOiJIUzI1NiJ9.abc", "Zx81kq0Lm3Np7Qr2St5Uv9"]) {
    assert.equal(looksLikeSecret(s), true, s);
  }
  for (const s of ["refund window", "30 days", "Room Juniper 4", "QW7-RT4M"]) assert.equal(looksLikeSecret(s), false, s);
});
