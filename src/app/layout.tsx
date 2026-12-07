import type { Metadata, Viewport } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Nav } from "@/components/nav";
// Self-hosted fonts (no request to Google at runtime or build time).
import "@fontsource-variable/inter";
import "@fontsource/barlow-condensed/600.css";
import "@fontsource/barlow-condensed/700.css";
import "@fontsource/barlow-condensed/800.css";
import "./globals.css";

export const metadata: Metadata = {
  title: "UFL Fantasy",
  description: "Redraft fantasy football for the United Football League",
  appleWebApp: { capable: true, title: "UFL Fantasy", statusBarStyle: "black-translucent" },
};

export const viewport: Viewport = { themeColor: "#0b1b33", viewportFit: "cover" };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="flex min-h-full flex-col bg-ground font-sans text-ink">
        <header className="sticky top-0 z-30 bg-ink pt-[env(safe-area-inset-top)] text-white">
          <div className="mx-auto flex h-14 w-full max-w-3xl items-center justify-between px-4 sm:px-6">
            <Link href="/" className="font-display text-xl font-extrabold tracking-[0.04em]" aria-label="UFL Fantasy home">
              UFL <span className="text-win">FANTASY</span>
            </Link>
            <Suspense fallback={null}>
              <Nav />
            </Suspense>
          </div>
        </header>
        {children}
      </body>
    </html>
  );
}
