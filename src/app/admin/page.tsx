import { Suspense } from "react";
import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/auth";
import { ActionForm } from "@/components/action-form";
import { BackLink, Card, H1, H2, Loading, Page, btn, btnGhost, input, label } from "@/components/ui";
import { addTeam, removeTestPlayers } from "./actions";
import { AdminNav } from "./admin-nav";
import { RosterTools } from "./roster-tools";

export default function AdminPage() {
  return (
    <Page>
      <BackLink href="/">Home</BackLink>
      <Suspense fallback={<Loading />}>
        <AdminContent />
      </Suspense>
    </Page>
  );
}

async function AdminContent() {
  const profile = await requireProfile("/admin");
  if (!profile.is_admin) {
    return (
      <Card>
        <p className="text-sm text-muted">This page is for the site admin.</p>
      </Card>
    );
  }

  const supabase = await createClient();
  const [{ data: teams, error: e1 }, { data: players, error: e2 }] = await Promise.all([
    supabase.from("ufl_teams").select("id, season, name, abbrev").order("season").order("name"),
    supabase.from("players").select("id, season, full_name, position, is_test, ufl_team_id, status").order("full_name").range(0, 4999),
  ]);

  if (e1 || e2) throw new Error(`Couldn't load the player pool: ${(e1 ?? e2)!.message}`);
  const summary = new Map<string, { real: number; test: number }>();
  for (const p of players ?? []) {
    if (p.status === "released") continue;
    const k = `${p.season} ${p.position}`;
    const s = summary.get(k) ?? { real: 0, test: 0 };
    if (p.is_test) s.test++;
    else s.real++;
    summary.set(k, s);
  }
  const seasons = [...new Set((teams ?? []).map((t) => t.season))];
  const testCount = (players ?? []).filter((p) => p.is_test).length;

  return (
    <>
      <H1 sub="Real-world UFL data shared by every league.">Admin</H1>
      <AdminNav active="/admin" />

      <Card className="mb-5">
        <H2>Player pool</H2>
        {seasons.map((season) => (
          <div key={season} className="mb-3">
            <div className="text-sm font-semibold">{season}</div>
            <div className="text-sm text-muted">
              {(teams ?? []).filter((t) => t.season === season).map((t) => t.abbrev).join(" · ")}
            </div>
            <div className="mt-1 flex flex-wrap gap-2 text-xs">
              {["QB", "RB", "WR", "TE", "K", "DST"].map((pos) => {
                const s = summary.get(`${season} ${pos}`);
                return (
                  <span key={pos} className="rounded bg-ground px-2 py-1">
                    {pos}: {s?.real ?? 0}
                    {s?.test ? ` (+${s.test} test)` : ""}
                  </span>
                );
              })}
            </div>
          </div>
        ))}
        {testCount > 0 && (
          <ActionForm
            action={removeTestPlayers}
            submitLabel={`Remove all ${testCount} test players`}
            buttonClassName={btnGhost}
            className="mt-2 space-y-2"
          >
            <p className="text-xs text-muted">
              Do this before your real draft. It won&apos;t work while a test league still has them on rosters.
            </p>
          </ActionForm>
        )}
      </Card>

      <Card className="mb-5">
        <H2>Add a UFL team</H2>
        <p className="mb-3 text-sm text-muted">For 2027, once the league confirms its 8 teams. Its DST is created automatically.</p>
        <ActionForm action={addTeam} submitLabel="Add team" buttonClassName={btn} className="grid gap-3 sm:grid-cols-[100px_1fr_100px_auto] sm:items-end">
          <div>
            <label className={label}>Season</label>
            <input name="season" type="number" defaultValue={2027} className={input} />
          </div>
          <div>
            <label className={label}>Name</label>
            <input name="name" required placeholder="Orlando Storm" className={input} />
          </div>
          <div>
            <label className={label}>Abbrev.</label>
            <input name="abbrev" required maxLength={4} placeholder="ORL" className={`${input} uppercase`} />
          </div>
        </ActionForm>
      </Card>

      <RosterTools
        seasons={seasons}
        teams={teams ?? []}
        players={(players ?? []).filter((p) => p.position !== "DST").map((p) => ({ id: p.id, season: p.season, name: p.full_name, position: p.position, teamId: p.ufl_team_id, released: p.status === "released" }))}
      />
    </>
  );
}
