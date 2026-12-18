-- Full-season simulation: weeks 1–8, playoffs (weeks 9–10), stat fixes after the fact.
-- Runs on the full schema (scripts/sql-full.mjs). Each scenario uses its own fake season
-- so finalize_week() in one can't touch another.
-- Every team starts one QB; a team's weekly score = that QB's points (set with t.pts).

create schema t;

create function t.eq(actual anycompatible, expected anycompatible, label text) returns void
language plpgsql as $$
begin
  if actual is distinct from expected then
    raise exception 'FAIL %: expected %, got %', label, expected, actual;
  end if;
end $$;

-- Admin who runs finalize. Sessions act as this user from here on.
do $$ declare v uuid := gen_random_uuid(); begin
  insert into auth.users (id, email) values (v, 'admin@test.local');
  update profiles set is_admin = true where id = v;
  perform set_config('request.jwt.claims', json_build_object('sub', v)::text, false);
end $$;

-- League with n teams named T1..Tn (draft slots 1..n). Team i owns the i-th QB.
create function t.league(p_season int, p_n int, p_tag text default '') returns uuid language plpgsql as $$
declare v_league uuid := gen_random_uuid(); v_team uuid; v_user uuid; v_player int; i int; w int;
begin
  insert into leagues (id, name, season, commissioner_id, invite_code, max_teams, settings, scoring)
  values (v_league, 'Sim ' || p_season, p_season, auth.uid(), 'SIM' || p_season || p_tag, greatest(p_n, 4),
          default_settings(), default_scoring());
  for i in 1..p_n loop
    v_user := gen_random_uuid();
    insert into auth.users (id, email) values (v_user, format('t%s-%s%s@test.local', i, p_season, p_tag));
    insert into fantasy_teams (league_id, owner_id, name, draft_slot)
    values (v_league, v_user, 'T' || i, i) returning id into v_team;
    select id into v_player from players where position = 'QB' order by id offset i - 1 limit 1;
    insert into roster_spots (league_id, fantasy_team_id, player_id, acquired_via) values (v_league, v_team, v_player, 'draft');
    for w in 1..10 loop
      insert into lineups (fantasy_team_id, week, slot, player_id) values (v_team, w, 'QB', v_player);
    end loop;
  end loop;
  perform generate_schedule(v_league);
  update leagues set draft_status = 'done' where id = v_league;
  return v_league;
end $$;

create function t.team(p_league uuid, p_name text) returns uuid language sql as $$
  select id from fantasy_teams where league_id = p_league and name = p_name;
$$;
create function t.name(p_team uuid) returns text language sql as $$
  select name from fantasy_teams where id = p_team;
$$;

-- Set team's score for a week (whole points; 25 passing yards = 1 point).
create function t.pts(p_league uuid, p_team text, p_week int, p_points int) returns void language sql as $$
  insert into player_week_stats (player_id, season, week, pass_yds)
  select rs.player_id, l.season, p_week, p_points * 25
  from roster_spots rs join leagues l on l.id = rs.league_id
  where rs.fantasy_team_id = t.team(p_league, p_team)
  on conflict (player_id, season, week) do update set pass_yds = excluded.pass_yds;
$$;

-- "home v away (home pts–away pts)" for a playoff week, in id order, joined with " | ".
create function t.bracket(p_league uuid, p_week int) returns text language sql as $$
  select string_agg(format('%s v %s (%s–%s)', t.name(home_team_id), t.name(away_team_id),
                           coalesce(home_points::text, '-'), coalesce(away_points::text, '-')), ' | ' order by id)
  from matchups where league_id = p_league and week = p_week and is_playoff;
$$;

create function t.standings(p_league uuid) returns text language sql as $$
  select string_agg(format('%s %s-%s-%s', t.name(fantasy_team_id), wins, losses, ties), ', ' order by rank)
  from league_standings(p_league);
$$;

create function t.waivers(p_league uuid, p_week int) returns text language sql as $$
  select string_agg(t.name(fantasy_team_id), ',' order by priority)
  from waiver_priority where league_id = p_league and week = p_week;
$$;

-- ===========================================================================
-- Scenario A: 8 teams. Team Ti scores 10*i every week, so T8 is best, T1 worst.
-- ===========================================================================
do $$
declare lg uuid := t.league(2091, 8); i int; w int;
begin
  for w in 1..8 loop
    for i in 1..8 loop perform t.pts(lg, 'T' || i, w, 10 * i); end loop;
  end loop;
  for w in 1..7 loop perform finalize_week(2091, w); end loop;
  perform t.eq((select count(*) from matchups where league_id = lg and is_playoff)::int, 0, 'A: no playoffs before week 8');
  perform t.eq(league_current_week(lg), 8, 'A: current week after 7 finals');

  perform finalize_week(2091, 8);
  perform t.eq(t.standings(lg), 'T8 8-0-0, T7 7-1-0, T6 6-2-0, T5 5-3-0, T4 3-5-0, T3 2-6-0, T2 1-7-0, T1 0-8-0',
               'A: standings after week 8');
  perform t.eq(t.bracket(lg, 9), 'T8 v T5 (-–-) | T7 v T6 (-–-)', 'A: semifinals 1v4, 2v3');
  perform t.eq(t.bracket(lg, 10), null, 'A: no final yet');
  perform t.eq(t.waivers(lg, 9), 'T1,T2,T3,T4,T5,T6,T7,T8', 'A: week 9 waivers worst first');

  -- Week 9: 4 seed (T5) upsets 1 seed (T8); 2 seed (T7) beats 3 seed (T6).
  perform t.pts(lg, 'T8', 9, 50); perform t.pts(lg, 'T5', 9, 80);
  perform t.pts(lg, 'T7', 9, 90); perform t.pts(lg, 'T6', 9, 60);
  for i in 1..4 loop perform t.pts(lg, 'T' || i, 9, 10); end loop;
  perform finalize_week(2091, 9);
  perform t.eq(t.bracket(lg, 9), 'T8 v T5 (50.00–80.00) | T7 v T6 (90.00–60.00)', 'A: semifinal scores');
  -- Higher remaining seed (T7, seed 2) hosts the final and wins a tie.
  perform t.eq(t.bracket(lg, 10), 'T7 v T5 (-–-)', 'A: final hosted by higher seed');

  -- Week 10: final ends in a tie -> home (higher seed) is champion in the app.
  perform t.pts(lg, 'T7', 10, 70); perform t.pts(lg, 'T5', 10, 70);
  perform finalize_week(2091, 10);
  perform t.eq(t.bracket(lg, 10), 'T7 v T5 (70.00–70.00)', 'A: final scored');
  perform t.eq(league_current_week(lg), 10, 'A: current week stays 10 at season end');

  -- Stat fix to week 8 (doesn't change seeding) re-finalized after the playoffs:
  -- playoff scores must survive.
  perform t.pts(lg, 'T1', 8, 11);
  perform finalize_week(2091, 8);
  perform t.eq(t.bracket(lg, 9), 'T8 v T5 (50.00–80.00) | T7 v T6 (90.00–60.00)', 'A: semis kept after week-8 re-finalize');
  perform t.eq(t.bracket(lg, 10), 'T7 v T5 (70.00–70.00)', 'A: final kept after week-8 re-finalize');

  -- Stat fix to week 9 that flips a semifinal (T6 now beats T7): final rebuilt AND rescored.
  perform t.pts(lg, 'T6', 9, 95);
  perform t.pts(lg, 'T6', 10, 66);
  perform finalize_week(2091, 9);
  perform t.eq(t.bracket(lg, 9), 'T8 v T5 (50.00–80.00) | T7 v T6 (90.00–95.00)', 'A: semis after week-9 fix');
  perform t.eq(t.bracket(lg, 10), 'T6 v T5 (66.00–70.00)', 'A: final rebuilt with week-10 scores');

  -- Re-finalizing week 9 with no changes is a no-op for the final.
  perform finalize_week(2091, 9);
  perform t.eq(t.bracket(lg, 10), 'T6 v T5 (66.00–70.00)', 'A: re-finalize week 9 no-op');
end $$;

-- ===========================================================================
-- Scenario B: tiebreaks. 6 teams; equal records split by points for, then draft slot.
-- Custom schedule so records are known.
-- ===========================================================================
do $$
declare lg uuid := t.league(2092, 6); w int;
begin
  delete from matchups where league_id = lg;
  -- Every week: T1 v T2, T3 v T4, T5 v T6.
  for w in 1..8 loop
    insert into matchups (league_id, week, home_team_id, away_team_id)
    values (lg, w, t.team(lg, 'T1'), t.team(lg, 'T2')),
           (lg, w, t.team(lg, 'T3'), t.team(lg, 'T4')),
           (lg, w, t.team(lg, 'T5'), t.team(lg, 'T6'));
    -- T1/T2 split 4-4; T3/T4 split 4-4 but T4 scores more; T5 beats T6 every week.
    if w % 2 = 1 then
      perform t.pts(lg, 'T1', w, 20); perform t.pts(lg, 'T2', w, 10);
      perform t.pts(lg, 'T3', w, 30); perform t.pts(lg, 'T4', w, 29);
    else
      perform t.pts(lg, 'T1', w, 10); perform t.pts(lg, 'T2', w, 20);
      perform t.pts(lg, 'T3', w, 30); perform t.pts(lg, 'T4', w, 50);
    end if;
    perform t.pts(lg, 'T5', w, 40); perform t.pts(lg, 'T6', w, 5);
  end loop;
  -- Week 8: make T5 v T6 a tie (counts as half a win).
  perform t.pts(lg, 'T5', 8, 5);
  for w in 1..8 loop perform finalize_week(2092, w); end loop;

  -- T5 7-0-1. T4 and T3 both 4-4: T4 has more PF (316 vs 240). T1 and T2 both 4-4 with 120 PF:
  -- draft slot breaks it (T1). T6 0-7-1.
  perform t.eq(t.standings(lg), 'T5 7-0-1, T4 4-4-0, T3 4-4-0, T1 4-4-0, T2 4-4-0, T6 0-7-1', 'B: tiebreak order');
  perform t.eq(t.bracket(lg, 9), 'T5 v T1 (-–-) | T4 v T3 (-–-)', 'B: 6 teams -> top 4 semis');
  -- Waivers: worst first; same as reverse standings.
  perform t.eq(t.waivers(lg, 9), 'T6,T2,T1,T3,T4,T5', 'B: week 9 waiver order');
end $$;

-- ===========================================================================
-- Scenario C: 5 teams (odd: one bye a week). Top 2, final = weeks 9 + 10 combined.
-- ===========================================================================
do $$
declare lg uuid := t.league(2093, 5); i int; w int; v_games int;
begin
  -- Odd team count: every team plays 2 games per 5-week cycle minus byes; check counts.
  perform t.eq((select count(*) from matchups where league_id = lg and not is_playoff)::int, 16, 'C: 2 games a week for 8 weeks');
  for i in 1..5 loop
    select count(*) into v_games from matchups
    where league_id = lg and not is_playoff and t.team(lg, 'T' || i) in (home_team_id, away_team_id);
    if v_games not between 6 and 7 then raise exception 'FAIL C: T% plays % games', i, v_games; end if;
  end loop;

  for w in 1..10 loop
    for i in 1..5 loop perform t.pts(lg, 'T' || i, w, 10 * i); end loop;
  end loop;
  for w in 1..8 loop perform finalize_week(2093, w); end loop;
  perform t.eq((select fantasy_team_id from league_standings(lg) where rank = 1), t.team(lg, 'T5'), 'C: T5 first');
  perform t.eq((select fantasy_team_id from league_standings(lg) where rank = 2), t.team(lg, 'T4'), 'C: T4 second');
  perform t.eq(t.bracket(lg, 9), 'T5 v T4 (-–-)', 'C: week 9 leg');
  perform t.eq(t.bracket(lg, 10), 'T5 v T4 (-–-)', 'C: week 10 leg');
  perform finalize_week(2093, 9);
  perform finalize_week(2093, 10);
  perform t.eq(t.bracket(lg, 9), 'T5 v T4 (50.00–40.00)', 'C: week 9 scored');
  perform t.eq(t.bracket(lg, 10), 'T5 v T4 (50.00–40.00)', 'C: week 10 scored');
  -- Week 8 stat fix after the season: both legs keep their scores.
  perform finalize_week(2093, 8);
  perform t.eq(t.bracket(lg, 9) || ' / ' || t.bracket(lg, 10), 'T5 v T4 (50.00–40.00) / T5 v T4 (50.00–40.00)', 'C: legs kept after week-8 re-finalize');
end $$;

-- ===========================================================================
-- Scenario D: 4 teams and 7 teams build the right bracket size.
-- ===========================================================================
do $$
declare l4 uuid := t.league(2094, 4); l7 uuid := t.league(2095, 7); i int; w int;
begin
  for w in 1..8 loop
    for i in 1..4 loop perform t.pts(l4, 'T' || i, w, 10 * i); end loop;
    for i in 1..7 loop perform t.pts(l7, 'T' || i, w, 10 * i); end loop;
    perform finalize_week(2094, w);
    perform finalize_week(2095, w);
  end loop;
  perform t.eq((select count(*) from matchups where league_id = l4 and is_playoff)::int, 2, 'D: 4 teams -> 2-leg final');
  perform t.eq(t.bracket(l7, 9), 'T7 v T4 (-–-) | T6 v T5 (-–-)', 'D: 7 teams -> top 4 semis');
  -- Every regular-season game got a score.
  perform t.eq((select count(*) from matchups where league_id in (l4, l7) and not is_playoff and home_points is null)::int, 0, 'D: all games scored');
end $$;

-- ===========================================================================
-- Scenario E (018): a league that finishes its draft AFTER week 1 is final
-- still gets week 1 scored, so its standings count it (bug seen in "Tesy 2").
-- ===========================================================================
do $$
declare early uuid := t.league(2088, 4); late uuid; i int;
begin
  for i in 1..4 loop perform t.pts(early, 'T' || i, 1, 10 * i); end loop;
  perform finalize_week(2088, 1);
  -- Drafted after the fact: same QBs, so the same week-1 scores.
  late := t.league(2088, 4, 'L');
  perform t.eq((select count(*) from matchups where league_id = late and week = 1 and home_points is null)::int, 0, 'E: late league week 1 scored');
  perform t.eq(t.standings(late), t.standings(early), 'E: late league standings match');
  perform t.eq((select sum(wins) from league_standings(late))::int, 2, 'E: two wins counted');
  -- Backfill path: wipe the stored scores, catch up again.
  update matchups set home_points = null, away_points = null where league_id = late and week = 1;
  perform t.eq(catch_up_final_weeks(late), 2, 'E: catch-up scores 2 games');
  perform t.eq(t.standings(late), t.standings(early), 'E: standings restored');
  -- Nothing to do the second time.
  perform t.eq(catch_up_final_weeks(late), 0, 'E: catch-up is a no-op when scored');
end $$;

drop schema t cascade;
select 'playoff simulation: all scenarios passed' as result;
