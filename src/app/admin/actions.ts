"use server";

// Admin-only tools for the real-world UFL data (teams + players).
// The database also enforces admin-only writes (RLS "admin write" policies).
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getProfile } from "@/lib/auth";
import type { ActionResult } from "@/components/action-form";

const POSITIONS = ["QB", "RB", "WR", "TE", "K"];

async function requireAdmin() {
  const profile = await getProfile();
  if (!profile?.is_admin) throw new Error("Admins only.");
}

export async function addTeam(_p: ActionResult, fd: FormData): Promise<ActionResult> {
  try {
    await requireAdmin();
  } catch {
    return { error: "Admins only." };
  }
  const season = Number(fd.get("season"));
  const name = String(fd.get("name") ?? "").trim();
  const abbrev = String(fd.get("abbrev") ?? "").trim().toUpperCase();
  if (!season || name.length < 2 || !/^[A-Z]{2,4}$/.test(abbrev)) return { error: "Need a season, name, and 2–4 letter abbreviation." };

  const supabase = await createClient();
  const { data: team, error } = await supabase
    .from("ufl_teams")
    .insert({ season, name, abbrev })
    .select("id")
    .single();
  if (error) return { error: error.message };
  // Every team gets its DST unit automatically.
  const { error: e2 } = await supabase
    .from("players")
    .insert({ season, full_name: `${name} DST`, position: "DST", kind: "team_unit", ufl_team_id: team.id });
  if (e2) return { error: e2.message };
  revalidatePath("/admin");
  return { ok: `Added ${name} (${abbrev}) and its DST.` };
}

/**
 * Paste one player per line:  Full Name, POS, TEAM
 *   e.g.  Jordan Ta'amu, QB, DC
 * Lines starting with # are ignored.
 */
export async function importPlayers(_p: ActionResult, fd: FormData): Promise<ActionResult> {
  try {
    await requireAdmin();
  } catch {
    return { error: "Admins only." };
  }
  const season = Number(fd.get("season"));
  const raw = String(fd.get("rows") ?? "");
  const supabase = await createClient();

  const { data: teams } = await supabase.from("ufl_teams").select("id, abbrev").eq("season", season);
  const teamId = new Map((teams ?? []).map((t) => [t.abbrev.toUpperCase(), t.id]));
  if (teamId.size === 0) return { error: `No UFL teams exist for ${season} yet. Add them first.` };

  const rows: { season: number; full_name: string; position: string; ufl_team_id: number }[] = [];
  const problems: string[] = [];
  raw.split(/\r?\n/).forEach((line, i) => {
    const l = line.trim();
    if (!l || l.startsWith("#")) return;
    const parts = l.split(/[,\t]/).map((x) => x.trim());
    const [name, pos, abbr] = [parts[0], parts[1]?.toUpperCase(), parts[2]?.toUpperCase()];
    if (!name || !POSITIONS.includes(pos ?? "") || !teamId.has(abbr ?? "")) {
      problems.push(`line ${i + 1}: "${l}"`);
      return;
    }
    rows.push({ season, full_name: name, position: pos!, ufl_team_id: teamId.get(abbr!)! });
  });

  if (problems.length) {
    return {
      error: `Fix these lines (format: Name, POS, TEAM, where POS is QB/RB/WR/TE/K and TEAM is one of ${[...teamId.keys()].join(", ")}): ${problems.slice(0, 5).join("; ")}${problems.length > 5 ? ` …and ${problems.length - 5} more` : ""}`,
    };
  }
  if (rows.length === 0) return { error: "Nothing to import." };

  const { error } = await supabase.from("players").insert(rows);
  if (error) return { error: error.message };
  revalidatePath("/admin");
  return { ok: `Imported ${rows.length} players for ${season}.` };
}

export async function removeTestPlayers(): Promise<ActionResult> {
  try {
    await requireAdmin();
  } catch {
    return { error: "Admins only." };
  }
  const supabase = await createClient();
  const { error, count } = await supabase.from("players").delete({ count: "exact" }).eq("is_test", true);
  if (error) {
    if (/foreign key/i.test(error.message))
      return { error: "Some test players are on a league roster or in a draft. Delete those test leagues first." };
    return { error: error.message };
  }
  revalidatePath("/admin");
  return { ok: `Removed ${count ?? 0} test players.` };
}
