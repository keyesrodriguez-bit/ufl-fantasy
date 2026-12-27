import { autoSubRules } from "@/lib/auto-subs";
import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/auth";
import { getLeague } from "@/lib/league";
import { LeagueTabs } from "@/components/league-tabs";
import { Card, H1, H2, Loading, Page } from "@/components/ui";
import { playoffFormat, scoringTables, type ScoreRow, type Scoring } from "@/lib/rules";

type Props = PageProps<"/leagues/[id]/rules">;

export default function RulesPage(props: Props) {
  return (
    <Page>
      <Suspense fallback={<Loading />}>
        <RulesContent params={props.params} />
      </Suspense>
    </Page>
  );
}

const SLOTS: [string, string][] = [
  ["QB", "Quarterback"],
  ["RB", "Running back"],
  ["WR × 2", "Wide receivers"],
  ["TE", "Tight end"],
  ["FLEX", "RB, WR or TE"],
  ["K", "Kicker"],
  ["DST", "A team's defense / special teams"],
];

function ScoreTable({ title, rows }: { title: string; rows: ScoreRow[] }) {
  if (!rows.length) return null;
  return (
    <div>
      <h3 className="mb-1 text-sm font-semibold">{title}</h3>
      <table className="w-full text-sm">
        <tbody>
          {rows.map((r) => (
            <tr key={r.stat} className="border-t border-line-soft">
              <td className="py-1.5 pr-3">{r.stat}</td>
              <td className="numeral py-1.5 text-right text-base whitespace-nowrap">{r.pts}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function List({ items }: { items: React.ReactNode[] }) {
  return (
    <ul className="list-disc space-y-1.5 pl-5 text-sm">
      {items.map((x, i) => (
        <li key={i}>{x}</li>
      ))}
    </ul>
  );
}

async function RulesContent({ params }: { params: Props["params"] }) {
  const { id } = await params;
  const profile = await requireProfile(`/leagues/${id}/rules`);
  const data = await getLeague(id);
  if (!data) notFound();
  const { league, teams } = data;
  const myTeam = teams.find((t) => t.owner_id === profile.id);
  const inSeason = league.draft_status === "done";

  const supabase = await createClient();
  const { data: sc, error } = await supabase.from("leagues").select("scoring").eq("id", id).single();
  if (error) throw new Error(error.message);
  const tables = scoringTables((sc?.scoring ?? {}) as Scoring);

  const s = league.settings;
  const subs = autoSubRules(s);
  const reg = s.regular_season_weeks ?? 8;
  const weeks = s.weeks ?? 10;
  const po = playoffFormat(teams.length >= 4 ? teams.length : league.max_teams, reg, weeks);
  const max = s.position_max ?? {};
  const maxText = (["QB", "RB", "WR", "TE", "K", "DST"] as const)
    .filter((p) => max[p] !== undefined)
    .map((p) => `${p} ${max[p]}`)
    .join(" · ");

  return (
    <>
      <H1 sub={`How ${league.name} works`}>Rules</H1>
      <LeagueTabs
        leagueId={league.id}
        active="overview"
        myTeamId={myTeam?.id}
        drafted={inSeason}
        drafting={league.draft_status === "in_progress"}
      />

      <Card className="mb-5">
        <H2>The short version</H2>
        <List
          items={[
            <>Head-to-head, redraft: one matchup a week, most points wins.</>,
            <>
              Weeks 1–{reg} are the regular season; weeks {reg + 1}–{weeks} are the playoffs ({po.who.toLowerCase()} teams).
            </>,
            <>Set your lineup before each player&apos;s game kicks off. Free agents can be added any time; players who already played go through waivers, worst team first.</>,
            <>Scores are live during the week and become official when the commissioner finalizes it (usually Mon or Tue).</>,
          ]}
        />
      </Card>

      <Card className="mb-5">
        <H2>Roster and lineup</H2>
        <table className="mb-3 w-full text-sm">
          <tbody>
            {SLOTS.map(([slot, who]) => (
              <tr key={slot} className="border-t border-line-soft first:border-t-0">
                <td className="w-24 py-1.5 font-semibold">{slot}</td>
                <td className="py-1.5 text-muted">{who}</td>
              </tr>
            ))}
            <tr className="border-t border-line-soft">
              <td className="py-1.5 font-semibold">Bench</td>
              <td className="py-1.5 text-muted">Up to {s.roster_size - 8} players (they don&apos;t score)</td>
            </tr>
          </tbody>
        </table>
        <List
          items={[
            <>
              <span className="font-semibold">{s.roster_size} players</span> max. Most of any one position you can have:{" "}
              <span className="font-semibold">{maxText}</span>.
            </>,
            <>The UFL has no bye weeks, so you never need a backup QB, K or DST. If one gets hurt, drop him and add a replacement.</>,
            <>An empty lineup slot scores 0.</>,
          ]}
        />
      </Card>

      <Card className="mb-5">
        <H2>Lineups and locks</H2>
        <List
          items={[
            <>Each player locks at his own game&apos;s kickoff. Until then you can swap him in or out.</>,
            <>Saving a lineup applies to that week and every week after it, so set it once and it sticks.</>,
            <>Once a week is final, its lineup is history and can&apos;t change.</>,
            ...(subs.max > 0
              ? [
                  <>
                    <span className="font-semibold">Auto-subs:</span> tap a starter and pick a bench player to back him up, up to {subs.max} per
                    week. If the starter has no stats when the week is finalized, the sub takes his spot, even if the sub&apos;s score is
                    negative. A player who dressed but recorded nothing counts as not playing.
                  </>,
                  <>
                    Both players in an auto-sub lock when the first of their games starts, and everyone in the league can see it.
                    {subs.laterOnly ? " The sub can't play before the starter." : ""}
                  </>,
                ]
              : []),
          ]}
        />
      </Card>

      <Card className="mb-5">
        <H2>Scoring</H2>
        <div className="grid gap-5 sm:grid-cols-2">
          <ScoreTable title="QB, RB, WR, TE" rows={tables.offense} />
          <div className="space-y-5">
            <ScoreTable title="Kicker" rows={tables.kicker} />
            <ScoreTable title="Defense / special teams" rows={tables.dst} />
          </div>
        </div>
        <p className="mt-3 text-xs text-muted">
          Overtime shootout tries count as 2-pt conversions, same as in regulation. A defense&apos;s points allowed is the
          official final score, overtime included.
        </p>
      </Card>

      <Card className="mb-5">
        <H2>Adding players (free agents and waivers)</H2>
        <List
          items={[
            <>
              <span className="font-semibold">Free agents join your team right away</span>, first come, first served. Tap Add, then
              pick who to drop (optional if you have room). You can&apos;t drop someone who already played that week.
            </>,
            <>
              <span className="font-semibold">Once a player&apos;s game kicks off, he&apos;s on waivers</span> until Wednesday at 9 AM ET. Put in a
              claim instead; rank as many as you like. If the week isn&apos;t final by then, its claims run as soon as it is.
            </>,
            <>
              <span className="font-semibold">A player another team drops is on waivers for 24 hours.</span> Claims on him run when the 24 hours
              are up. The team that dropped him can take him back.
            </>,
            <>Your open claims and trade offers are all on the Pending moves page, linked from your team.</>,
            <>
              Claims run in rounds: each round, every team in priority order gets its best claim that&apos;s still possible.
            </>,
            <>
              <span className="font-semibold">Worst team picks first.</span> Ties go to the team with fewer points for. Week 1
              uses reverse draft order. Winning a claim doesn&apos;t move you to the back; the order only changes when standings
              update after each week.
            </>,
            <>Claims that would break the roster limits are skipped. If the player you&apos;re dropping has already played, the claim waits until the week is final.</>,
            <>Only you can see your claims until they run.</>,
            <>Drops happen right away (unless his game has started; then wait until the week is final).</>,
          ]}
        />
      </Card>

      <Card className="mb-5">
        <H2>Trades</H2>
        <p className="text-sm">
          Send an offer from the Trades page (up to 6 players a side). The other team accepts or rejects it; an
          accepted trade happens right away and the players leave every lineup from this week on. Rosters must stay
          inside the limits after the trade. Players whose game has started that week can&apos;t be traded until the
          week is final. You can put players on the trade block so the league knows they&apos;re available. The
          commissioner can veto an offer before it&apos;s accepted, and can also enter a trade directly.
        </p>
      </Card>

      <Card className="mb-5">
        <H2>Standings and playoffs</H2>
        <List
          items={[
            <>Standings go by win % (a tie counts as half a win), then total points for, then draft order.</>,
            <>
              <span className="font-semibold">{po.who}</span> make the playoffs after week {reg}.
            </>,
            ...po.how.map((h) => <>{h}</>),
          ]}
        />
      </Card>

      <Card className="mb-5">
        <H2>Coach Rating, awards and recaps</H2>
        <List
          items={[
            <>
              <span className="font-semibold">Coach Rating</span> = points your starters scored ÷ the best lineup you could
              have started from your roster that week. 100% means you started the perfect lineup.
            </>,
            <>Each final week gets awards (high score, closest game, bench blunder, best coach, waiver steal).</>,
            <>Any final week has a shareable recap image: Matchup tab → &ldquo;Share week N recap.&rdquo;</>,
          ]}
        />
      </Card>

      <Card className="mb-5">
        <H2>Your account</H2>
        <List
          items={[
            <>
              Forgot your password? Ask the commissioner for a temporary one, sign in with it, then change it under{" "}
              <Link href="/account" className="font-semibold text-brand hover:underline">
                Account
              </Link>
              .
            </>,
            <>
              Put it on your home screen and it opens like an app: iPhone, Share → Add to Home Screen; Android, the ⋮ menu →
              Add to Home screen.
            </>,
          ]}
        />
      </Card>
    </>
  );
}
