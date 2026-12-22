import type { Metadata, Viewport } from "next";
import { Fraunces, Source_Sans_3 } from "next/font/google";
import "./globals.css";
import { TourButton } from "@/components/tour.tsx";

const display = Fraunces({ subsets: ["latin"], variable: "--font-fraunces", axes: ["opsz", "SOFT"] });
const text = Source_Sans_3({ subsets: ["latin"], variable: "--font-text" });

export const metadata: Metadata = {
  title: "Unsay: take back what your agents remember",
  description: "Finds every copy of a fact in a Meko datapack, removes it by a route that works, and proves it with a signed receipt.",
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#f6f1e7" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${display.variable} ${text.variable}`}>
      <body className="min-h-dvh">
        <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:bg-ink focus:px-3 focus:py-2 focus:text-paper">Skip to content</a>
        <header className="mx-auto flex max-w-5xl items-baseline justify-between gap-4 px-5 py-6">
          <a href="/" className="font-display text-2xl font-semibold tracking-tight">Unsay</a>
          <nav aria-label="Main" className="flex flex-wrap justify-end gap-x-5 gap-y-1 text-[15px] text-ink-soft">
            <a className="hover:text-ink" href="/connect">Your datapack</a>
            <a className="hover:text-ink" href="/verify">Verify a receipt</a>
            <a className="hover:text-ink" href="/why">Why</a>
            <TourButton />
          </nav>
        </header>
        <main id="main" className="mx-auto max-w-5xl px-5 pb-24">{children}</main>
        {process.env.UNSAY_FREE_HOST === "1" && (
          <footer className="mx-auto max-w-5xl px-5 pb-10 text-[14px] text-ink-soft">
            This site runs on a free host. After a quiet spell it goes to sleep, so the first visit takes about a minute to load.
          </footer>
        )}
      </body>
    </html>
  );
}
