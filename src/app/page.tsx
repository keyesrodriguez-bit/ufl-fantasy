import { Suspense } from "react";
import { createClient } from "@/lib/supabase/server";

type Team = { id: number; name: string; abbrev: string };

// Static shell renders instantly; the live DB check streams in (Cache Components).
export default function Home() {
  return (
    <main className="mx-auto w-full max-w-2xl px-6 py-16">
      <p className="text-sm font-semibold uppercase tracking-widest text-emerald-600">
        Spring 2027
      </p>
      <h1 className="mt-2 text-4xl font-bold">UFL Fantasy</h1>
      <p className="mt-3 text-zinc-600">
        Redraft, head-to-head fantasy football for the United Football League.
        Draft week: March 22–25, 2027.
      </p>
      <Suspense
        fallback={<div className="mt-8 text-sm text-zinc-500">Checking database…</div>}
      >
        <DbStatus />
      </Suspense>
    </main>
  );
}

async function DbStatus() {
  const supabase = await createClient();
  const { data: teams, error } = await supabase
    .from("ufl_teams")
    .select("id, name, abbrev")
    .eq("season", 2026)
    .order("name");

  const connected = !error && teams !== null;

  return (
    <>
      <div
        className={`mt-8 rounded-lg border px-4 py-3 text-sm ${
          connected
            ? "border-emerald-300 bg-emerald-50 text-emerald-800"
            : "border-red-300 bg-red-50 text-red-800"
        }`}
      >
        {connected
          ? `Database connected · ${teams.length} UFL teams loaded`
          : `Database not connected: ${error?.message ?? "unknown error"}`}
      </div>

      {connected && (
        <ul className="mt-6 grid grid-cols-2 gap-3">
          {(teams as Team[]).map((t) => (
            <li key={t.id} className="rounded-lg border border-zinc-200 px-4 py-3">
              <span className="font-mono text-xs text-zinc-500">{t.abbrev}</span>
              <div className="font-medium">{t.name}</div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
