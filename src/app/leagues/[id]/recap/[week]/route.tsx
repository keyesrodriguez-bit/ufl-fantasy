import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import { type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getProfile } from "@/lib/auth";
import { getLeague } from "@/lib/league";
import { getCoach } from "@/lib/coach-server";
import { buildRecap, type RecapMatchup } from "@/lib/recap";
import { CARD, RecapCard } from "./card";

/**
 * Weekly recap card as a PNG: /leagues/<id>/recap/<week>
 * League members only (same read rules as the league pages). Finalized weeks only.
 */
let fonts: Promise<{ name: string; data: Buffer; weight: 500 | 600 | 700 | 800; style: "normal" }[]> | null = null;
const loadFonts = () =>
  (fonts ??= Promise.all(
    ([500, 600, 700, 800] as const).map(async (weight) => ({
      name: "Barlow Condensed",
      data: await readFile(join(process.cwd(), "assets/fonts", `barlow-condensed-latin-${weight}-normal.woff`)),
      weight,
      style: "normal" as const,
    })),
  ));

const text = (msg: string, status: number) =>
  new Response(msg, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

export async function GET(_req: NextRequest, ctx: RouteContext<"/leagues/[id]/recap/[week]">) {
  const { id, week: w } = await ctx.params;
  const week = Number(w);
  if (!Number.isInteger(week) || week < 1 || week > 10) return text("No such week.", 404);

  const profile = await getProfile();
  if (!profile) return text("Sign in to see this recap.", 401);
  const data = await getLeague(id);
  if (!data) return text("League not found.", 404);
  const { league, teams } = data;

  const supabase = await createClient();
  const [{ data: mu, error: e1 }, { data: sw, error: e2 }] = await Promise.all([
    supabase
      .from("matchups")
      .select("week, home_team_id, away_team_id, home_points, away_points, is_playoff")
      .eq("league_id", id),
    supabase.from("stat_weeks").select("week").eq("season", league.season).eq("is_final", true),
  ]);
  const err = e1 ?? e2;
  if (err) return text(`Couldn't load the week: ${err.message}`, 500);
  const finalWeeks = (sw ?? []).map((x) => x.week as number);
  if (!finalWeeks.includes(week)) return text(`Week ${week} isn't final yet.`, 404);

  const coach = await getCoach(league, teams);
  const recap = buildRecap({
    league: league.name,
    season: league.season,
    week,
    regularWeeks: league.settings.regular_season_weeks ?? 8,
    teams,
    matchups: (mu ?? []) as RecapMatchup[],
    finalWeeks,
    lines: coach.byWeek[week] ?? {},
    playerOfWeek: coach.playerOfWeek[week] ?? null,
  });

  return new ImageResponse(<RecapCard recap={recap} />, {
    ...CARD,
    fonts: await loadFonts(),
    headers: { "Cache-Control": "private, max-age=300" },
  });
}
