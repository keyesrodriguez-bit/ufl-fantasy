"use client";

// Shown when a page fails to load its data. Better than quietly showing empty
// lists (which is how the "no leagues" bug hid itself).
import { useEffect } from "react";
import Link from "next/link";
import { btn, btnGhost } from "@/components/ui";

export default function ErrorPage({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <main className="mx-auto w-full max-w-md px-4 py-16 text-center">
      <h1 className="text-2xl font-bold text-zinc-900">Something went wrong</h1>
      <p className="mt-2 text-sm text-zinc-600">
        This page couldn&apos;t load. Try again, and if it keeps happening, tell the commissioner what you were doing.
      </p>
      <div className="mt-6 flex justify-center gap-3">
        <button onClick={() => retry()} className={btn}>
          Try again
        </button>
        <Link href="/" className={btnGhost}>
          Home
        </Link>
      </div>
    </main>
  );
}
