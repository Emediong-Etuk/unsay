"use client";
// "Try it yourself": starts the demo (or shows the recorded run) and moves to step 1.
// Without JavaScript it is a plain link to the demo.
export function TryButton() {
  return (
    <a
      href="#demo"
      onClick={(e) => { e.preventDefault(); window.dispatchEvent(new CustomEvent("unsay:try")); }}
      className="inline-flex min-h-12 items-center bg-ink px-7 py-3 text-lg text-paper transition-colors hover:bg-ink-soft"
    >
      Try it yourself
    </a>
  );
}
