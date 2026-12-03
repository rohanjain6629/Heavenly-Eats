import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "Open GF Score",
  description: "An open, evidence-backed gluten-free risk guide for restaurants.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full flex flex-col">
        <header className="border-b border-black/10 dark:border-white/15">
          <nav className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3">
            <Link href="/" className="font-semibold tracking-tight">
              Open GF Score
            </Link>
            <div className="flex gap-4 text-sm text-zinc-600 dark:text-zinc-400">
              <Link href="/r/berkeley-ca" className="hover:text-zinc-900 dark:hover:text-zinc-100">
                Berkeley
              </Link>
              <Link href="/methodology" className="hover:text-zinc-900 dark:hover:text-zinc-100">
                How it works
              </Link>
            </div>
          </nav>
        </header>
        <div className="flex-1">{children}</div>
        <footer className="border-t border-black/10 px-4 py-6 text-xs text-zinc-600 dark:border-white/15 dark:text-zinc-400">
          <ul className="mx-auto flex max-w-6xl flex-wrap gap-x-4 gap-y-1">
            <li>
              Restaurant data ©{" "}
              <a className="underline" href="https://www.openstreetmap.org/copyright">
                OpenStreetMap contributors (ODbL)
              </a>
            </li>
            <li>© Overture Maps Foundation</li>
            <li>Map tiles: OpenFreeMap © OpenMapTiles</li>
          </ul>
        </footer>
      </body>
    </html>
  );
}
