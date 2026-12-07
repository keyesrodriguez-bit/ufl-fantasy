-- UFL Fantasy — Phase 3: scoring, week finalization, standings, waivers,
-- drops, commissioner trades, playoffs.
-- Run AFTER 005-position-limits.sql.

-- ============================================================
-- Week helpers
-- ============================================================
-- The league's "current week" = first week whose stats aren't final yet (1–10).
create or replace function public.league_current_week(p_league uuid) returns int
language sql stable security definer set search_path = public as $$
  select least(
    (l.settings->>'weeks')::int,
    1 + coalesce((select max(week) from stat_weeks sw where sw.season = l.season and sw.is_final), 0))
  from leagues l where l.id = p_league;
$$;

-- Remove a player from a team's lineups from p_from_week on, except weeks where he's already locked.
create or replace function public.clear_from_lineups(p_team uuid, p_player int, p_season int, p_from_week int)
returns void language sql security definer set search_path = public as $$
  delete from lineups
  where fantasy_team_id = p_team and player_id = p_player and week >= p_from_week
    and not player_locked(p_player, p_season, week);
$$;

-- ============================================================
-- Scoring (single source of truth for fantasy points)
-- ============================================================
create or replace function public.player_points(s player_week_stats, sc jsonb) returns numeric
language sql immutable as $$
  select round((
      s.pass_yds * (sc->>'pass_yds')::numeric + s.pass_td * (sc->>'pass_td')::numeric
    + s.pass_int * (sc->>'pass_int')::numeric
    + s.rush_yds * (sc->>'rush_yds')::numeric + s.rush_td * (sc->>'rush_td')::numeric
    + s.rec * (sc->>'rec')::numeric + s.rec_yds * (sc->>'rec_yds')::numeric + s.rec_td * (sc->>'rec_td')::numeric
    + s.fumbles_lost * (sc->>'fumbles_lost')::numeric
    + s.conv_2pt * (sc->>'conv_2pt')::numeric + s.conv_3pt * (sc->>'conv_3pt')::numeric
    + s.pat_made * (sc->>'pat_made')::numeric + s.pat_missed * (sc->>'pat_missed')::numeric
    + s.fg_0_39 * (sc->>'fg_0_39')::numeric + s.fg_40_49 * (sc->>'fg_40_49')::numeric
    + s.fg_50_59 * (sc->>'fg_50_59')::numeric + s.fg_60_plus * (sc->>'fg_60_plus')::numeric
    + s.fg_missed * (sc->>'fg_missed')::numeric
    + s.sacks * (sc->>'sacks')::numeric + s.def_int * (sc->>'def_int')::numeric
    + s.fumble_rec * (sc->>'fumble_rec')::numeric + s.def_td * (sc->>'def_td')::numeric
    + s.safeties * (sc->>'safeties')::numeric + s.blocked_kicks * (sc->>'blocked_kicks')::numeric
    + coalesce((
        select (t->>'pts')::numeric
        from jsonb_array_elements(sc->'points_allowed') t
        where s.points_allowed is not null and s.points_allowed <= (t->>'max')::int
        order by (t->>'max')::int limit 1), 0)
  ), 2);
$$;

-- Points for every player on a team's roster for a week (starters + bench).
-- Runs as the caller, so normal read rules apply.
create or replace function public.team_week_points(p_team uuid, p_week int)
returns table (player_id int, points numeric, has_stats boolean)
language sql stable as $$
  select rs.player_id,
         coalesce(player_points(s, lg.scoring), 0),
         s.player_id is not null
  from roster_spots rs
  join leagues lg on lg.id = rs.league_id
  left join player_week_stats s on s.player_id = rs.player_id and s.season = lg.season and s.week = p_week
  where rs.fantasy_team_id = p_team;
$$;

-- Starter points for every team in a league for a week (powers live matchup scores).
create or replace function public.league_week_scores(p_league uuid, p_week int)
returns table (fantasy_team_id uuid, slot text, player_id int, points numeric)
language sql stable as $$
  select l.fantasy_team_id, l.slot, l.player_id, coalesce(player_points(s, lg.scoring), 0)
  from lineups l
  join fantasy_teams t on t.id = l.fantasy_team_id and t.league_id = p_league
  join leagues lg on lg.id = p_league
  left join player_week_stats s on s.player_id = l.player_id and s.season = lg.season and s.week = p_week
  where l.week = p_week;
$$;

create or replace function public.team_week_total(p_team uuid, p_week int) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(sum(player_points(s, lg.scoring)), 0)
  from lineups l
  join fantasy_teams t on t.id = l.fantasy_team_id
  join leagues lg on lg.id = t.league_id
  left join player_week_stats s on s.player_id = l.player_id and s.season = lg.season and s.week = p_week
  where l.fantasy_team_id = p_team and l.week = p_week and s.player_id is not null;
$$;

-- ============================================================
-- Standings (final regular-season weeks only)
-- ============================================================
create or replace function public.league_standings(p_league uuid)
returns table (fantasy_team_id uuid, wins int, losses int, ties int, points_for numeric, points_against numeric, rank int)
language sql stable security definer set search_path = public as $$
  with lg as (select * from leagues where id = p_league),
  games as (
    select m.home_team_id as team, m.home_points as pf, m.away_points as pa
    from matchups m join lg on lg.id = m.league_id
    join stat_weeks sw on sw.season = lg.season and sw.week = m.week and sw.is_final
    where not m.is_playoff and m.home_points is not null
    union all
    select m.away_team_id, m.away_points, m.home_points
    from matchups m join lg on lg.id = m.league_id
    join stat_weeks sw on sw.season = lg.season and sw.week = m.week and sw.is_final
    where not m.is_playoff and m.away_points is not null
  ),
  agg as (
    select t.id,
           count(*) filter (where g.pf > g.pa)::int as w,
           count(*) filter (where g.pf < g.pa)::int as l,
           count(*) filter (where g.pf = g.pa)::int as ti,
           coalesce(sum(g.pf), 0) as pf,
           coalesce(sum(g.pa), 0) as pa,
           t.draft_slot
    from fantasy_teams t left join games g on g.team = t.id
    where t.league_id = p_league
      -- members, the admin, or internal jobs (no user) only
      and (auth.uid() is null or is_league_member(p_league) or is_admin())
    group by t.id, t.draft_slot
  )
  select id, w, l, ti, pf, pa,
         row_number() over (
           order by (w + 0.5 * ti) / greatest(w + l + ti, 1) desc, pf desc, draft_slot)::int
  from agg
  order by 7;
$$;

-- ============================================================
-- Waiver priority: worst team first; week 1 = reverse draft order
-- ============================================================
create or replace function public.compute_waiver_priority(p_league uuid, p_week int)
returns void language plpgsql security definer set search_path = public as $$
begin
  delete from waiver_priority where league_id = p_league and week = p_week;
  if exists (
    select 1 from stat_weeks sw join leagues l on l.season = sw.season
    where l.id = p_league and sw.is_final
  ) then
    insert into waiver_priority (league_id, week, fantasy_team_id, priority)
    select p_league, p_week, s.fantasy_team_id, row_number() over (order by s.rank desc)
    from league_standings(p_league) s;
  else
    insert into waiver_priority (league_id, week, fantasy_team_id, priority)
    select p_league, p_week, t.id, row_number() over (order by t.draft_slot desc nulls last)
    from fantasy_teams t where t.league_id = p_league;
  end if;
end $$;

create or replace function public.ensure_waiver_priority(p_league uuid, p_week int)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from waiver_priority where league_id = p_league and week = p_week) then
    perform compute_waiver_priority(p_league, p_week);
  end if;
end $$;

-- ============================================================
-- Roster checks shared by waivers and trades
-- ============================================================
-- After removing p_out and adding p_in (either may be empty), is the roster legal?
create or replace function public.roster_change_error(p_team uuid, p_out int[], p_in int[])
returns text language plpgsql stable security definer set search_path = public as $$
declare
  v_settings jsonb;
  v_size int;
  r record;
begin
  select l.settings into v_settings from leagues l join fantasy_teams t on t.league_id = l.id where t.id = p_team;

  select count(*) into v_size from (
    select player_id from roster_spots where fantasy_team_id = p_team and not (player_id = any(p_out))
    union all select unnest(p_in)) x;
  if v_size > (v_settings->>'roster_size')::int then
    return format('Rosters max out at %s players. Choose someone to drop.', v_settings->>'roster_size');
  end if;

  for r in
    select p.position, count(*) as n
    from (select player_id from roster_spots where fantasy_team_id = p_team and not (player_id = any(p_out))
          union all select unnest(p_in)) x
    join players p on p.id = x.player_id
    group by p.position
  loop
    if (v_settings->'position_max'->>r.position::text) is not null
       and r.n > (v_settings->'position_max'->>r.position::text)::int then
      return format('That would give the team %s %s (max %s).', r.n, r.position, v_settings->'position_max'->>r.position::text);
    end if;
  end loop;
  return null;
end $$;

-- ============================================================
-- Drops (immediate) and waiver claims
-- ============================================================
create or replace function public.drop_player(p_team uuid, p_player int)
returns void language plpgsql security definer set search_path = public as $$
declare v_league leagues%rowtype; v_week int;
begin
  perform require_login();
  if not can_manage_team(p_team) then raise exception 'That''s not your team.'; end if;
  select l.* into v_league from leagues l join fantasy_teams t on t.league_id = l.id where t.id = p_team for update of l;
  if v_league.draft_status <> 'done' then raise exception 'Roster moves open after the draft.'; end if;
  if not exists (select 1 from roster_spots where fantasy_team_id = p_team and player_id = p_player) then
    raise exception 'That player isn''t on your roster.';
  end if;
  v_week := league_current_week(v_league.id);
  if player_locked(p_player, v_league.season, v_week) then
    raise exception 'He''s locked: his game this week has started.';
  end if;

  delete from roster_spots where fantasy_team_id = p_team and player_id = p_player;
  perform clear_from_lineups(p_team, p_player, v_league.season, v_week);
  update waiver_claims set status = 'cancelled', note = 'Drop player was released'
    where fantasy_team_id = p_team and drop_player_id = p_player and status = 'pending';
  insert into transactions (league_id, type, fantasy_team_id, player_id, details, created_by)
  values (v_league.id, 'drop', p_team, p_player, jsonb_build_object('week', v_week), auth.uid());
end $$;

create or replace function public.submit_claim(p_team uuid, p_add int, p_drop int)
returns void language plpgsql security definer set search_path = public as $$
declare v_league leagues%rowtype; v_week int; v_rank int;
begin
  perform require_login();
  if not can_manage_team(p_team) then raise exception 'That''s not your team.'; end if;
  select l.* into v_league from leagues l join fantasy_teams t on t.league_id = l.id where t.id = p_team;
  if v_league.draft_status <> 'done' then raise exception 'Waivers open after the draft.'; end if;
  if not exists (select 1 from players where id = p_add and season = v_league.season) then
    raise exception 'That player isn''t in this league''s season.';
  end if;
  if exists (select 1 from roster_spots where league_id = v_league.id and player_id = p_add) then
    raise exception 'He''s already on a roster.';
  end if;
  if p_drop is not null and not exists (select 1 from roster_spots where fantasy_team_id = p_team and player_id = p_drop) then
    raise exception 'The player you''re dropping isn''t on your roster.';
  end if;
  v_week := league_current_week(v_league.id);
  if exists (select 1 from waiver_claims where fantasy_team_id = p_team and week = v_week and status = 'pending'
             and add_player_id = p_add and drop_player_id is not distinct from p_drop) then
    raise exception 'You already have that claim in.';
  end if;
  select coalesce(max(team_rank), 0) + 1 into v_rank from waiver_claims where fantasy_team_id = p_team and week = v_week;
  insert into waiver_claims (league_id, fantasy_team_id, week, add_player_id, drop_player_id, team_rank)
  values (v_league.id, p_team, v_week, p_add, p_drop, v_rank);
  perform ensure_waiver_priority(v_league.id, v_week);
end $$;

create or replace function public.cancel_claim(p_claim int)
returns void language plpgsql security definer set search_path = public as $$
declare v_team uuid;
begin
  perform require_login();
  select fantasy_team_id into v_team from waiver_claims where id = p_claim and status = 'pending';
  if v_team is null or not can_manage_team(v_team) then raise exception 'Claim not found.'; end if;
  update waiver_claims set status = 'cancelled', processed_at = now(), note = 'Cancelled' where id = p_claim;
end $$;

-- Move a claim up (-1) or down (+1) in the team's preference order.
create or replace function public.move_claim(p_claim int, p_dir int)
returns void language plpgsql security definer set search_path = public as $$
declare c waiver_claims%rowtype; o waiver_claims%rowtype;
begin
  perform require_login();
  select * into c from waiver_claims where id = p_claim and status = 'pending';
  if not found or not can_manage_team(c.fantasy_team_id) then raise exception 'Claim not found.'; end if;
  select * into o from waiver_claims
  where fantasy_team_id = c.fantasy_team_id and week = c.week and status = 'pending'
    and (case when p_dir < 0 then team_rank < c.team_rank else team_rank > c.team_rank end)
  order by case when p_dir < 0 then -team_rank else team_rank end limit 1;
  if not found then return; end if;
  update waiver_claims set team_rank = -1 where id = c.id;
  update waiver_claims set team_rank = c.team_rank where id = o.id;
  update waiver_claims set team_rank = o.team_rank where id = c.id;
end $$;

-- Run waivers for one league: rounds in priority order, each team gets its
-- top valid claim per round, until nothing more can be awarded.
-- Internal worker (not callable by users). process_waivers() below is the
-- user-facing wrapper that checks permissions.
create or replace function public.run_waivers(p_league uuid)
returns int language plpgsql security definer set search_path = public as $$
declare
  v_league leagues%rowtype;
  v_week int;
  v_awarded int := 0;
  v_progress boolean;
  pr record;
  c record;
  v_err text;
begin
  select * into v_league from leagues where id = p_league for update;
  if not found or v_league.draft_status <> 'done' then return 0; end if;

  v_week := league_current_week(p_league);
  perform ensure_waiver_priority(p_league, v_week);

  loop
    v_progress := false;
    for pr in select fantasy_team_id from waiver_priority
              where league_id = p_league and week = v_week order by priority loop
      for c in select * from waiver_claims
               where fantasy_team_id = pr.fantasy_team_id and week = v_week and status = 'pending'
               order by team_rank loop
        -- Player already taken → lost
        if exists (select 1 from roster_spots where league_id = p_league and player_id = c.add_player_id) then
          update waiver_claims set status = 'lost', processed_at = now(), note = 'Another team got him first' where id = c.id;
          continue;
        end if;
        -- Drop player gone, or anyone locked → invalid
        if c.drop_player_id is not null and not exists (
             select 1 from roster_spots where fantasy_team_id = c.fantasy_team_id and player_id = c.drop_player_id) then
          update waiver_claims set status = 'invalid', processed_at = now(), note = 'The player to drop is no longer on the roster' where id = c.id;
          continue;
        end if;
        if player_locked(c.add_player_id, v_league.season, v_week)
           or (c.drop_player_id is not null and player_locked(c.drop_player_id, v_league.season, v_week)) then
          update waiver_claims set status = 'invalid', processed_at = now(), note = 'A player in this claim is locked for the week' where id = c.id;
          continue;
        end if;
        v_err := roster_change_error(c.fantasy_team_id,
                   case when c.drop_player_id is null then '{}'::int[] else array[c.drop_player_id] end,
                   array[c.add_player_id]);
        if v_err is not null then
          update waiver_claims set status = 'invalid', processed_at = now(), note = v_err where id = c.id;
          continue;
        end if;

        -- Award it
        if c.drop_player_id is not null then
          delete from roster_spots where fantasy_team_id = c.fantasy_team_id and player_id = c.drop_player_id;
          perform clear_from_lineups(c.fantasy_team_id, c.drop_player_id, v_league.season, v_week);
          insert into transactions (league_id, type, fantasy_team_id, player_id, details)
          values (p_league, 'drop', c.fantasy_team_id, c.drop_player_id, jsonb_build_object('week', v_week, 'via', 'waiver'));
        end if;
        insert into roster_spots (league_id, fantasy_team_id, player_id, acquired_via)
        values (p_league, c.fantasy_team_id, c.add_player_id, 'waiver');
        insert into transactions (league_id, type, fantasy_team_id, player_id, details)
        values (p_league, 'waiver_add', c.fantasy_team_id, c.add_player_id, jsonb_build_object('week', v_week, 'claim', c.id));
        update waiver_claims set status = 'won', processed_at = now(), note = 'Claim won' where id = c.id;
        v_awarded := v_awarded + 1;
        v_progress := true;
        exit;  -- one award per team per round
      end loop;
    end loop;
    exit when not v_progress;
  end loop;
  return v_awarded;
end $$;

-- "Run waivers now" button: commissioner or admin only.
create or replace function public.process_waivers(p_league uuid)
returns int language plpgsql security definer set search_path = public as $$
begin
  perform require_login();
  if not exists (select 1 from leagues where id = p_league and commissioner_id = auth.uid()) and not is_admin() then
    raise exception 'Only the commissioner can run waivers.';
  end if;
  return run_waivers(p_league);
end $$;

-- Cron entry point: every drafted league.
create or replace function public.process_all_waivers()
returns int language plpgsql security definer set search_path = public as $$
declare l record; n int := 0;
begin
  for l in select id from leagues where draft_status = 'done' loop
    n := n + run_waivers(l.id);
  end loop;
  return n;
end $$;

-- ============================================================
-- Commissioner trades
-- ============================================================
create or replace function public.commish_trade(p_league uuid, p_team_a uuid, p_players_a int[], p_team_b uuid, p_players_b int[])
returns void language plpgsql security definer set search_path = public as $$
declare v_league leagues%rowtype; v_week int; v_err text; pid int;
begin
  perform require_login();
  select * into v_league from leagues where id = p_league for update;
  if not found or v_league.commissioner_id <> auth.uid() then raise exception 'Only the commissioner can enter trades.'; end if;
  if v_league.draft_status <> 'done' then raise exception 'Trades open after the draft.'; end if;
  if p_team_a = p_team_b then raise exception 'Pick two different teams.'; end if;
  if coalesce(array_length(p_players_a, 1), 0) + coalesce(array_length(p_players_b, 1), 0) = 0 then
    raise exception 'Pick at least one player.';
  end if;
  if exists (select 1 from unnest(p_players_a) x where not exists (
      select 1 from roster_spots where fantasy_team_id = p_team_a and player_id = x))
     or exists (select 1 from unnest(p_players_b) x where not exists (
      select 1 from roster_spots where fantasy_team_id = p_team_b and player_id = x)) then
    raise exception 'Every traded player must be on the team giving him up.';
  end if;

  v_week := league_current_week(p_league);
  foreach pid in array p_players_a || p_players_b loop
    if player_locked(pid, v_league.season, v_week) then
      raise exception 'A player in this trade is locked (his game this week has started). Try after the week.';
    end if;
  end loop;

  v_err := roster_change_error(p_team_a, p_players_a, p_players_b);
  if v_err is not null then raise exception 'Team 1: %', v_err; end if;
  v_err := roster_change_error(p_team_b, p_players_b, p_players_a);
  if v_err is not null then raise exception 'Team 2: %', v_err; end if;

  foreach pid in array p_players_a loop
    perform clear_from_lineups(p_team_a, pid, v_league.season, v_week);
    update roster_spots set fantasy_team_id = p_team_b, acquired_via = 'trade', acquired_at = now()
      where fantasy_team_id = p_team_a and player_id = pid;
  end loop;
  foreach pid in array p_players_b loop
    perform clear_from_lineups(p_team_b, pid, v_league.season, v_week);
    update roster_spots set fantasy_team_id = p_team_a, acquired_via = 'trade', acquired_at = now()
      where fantasy_team_id = p_team_b and player_id = pid;
  end loop;
  -- Pending claims that would drop a traded player can't work anymore.
  update waiver_claims set status = 'cancelled', note = 'Drop player was traded'
    where status = 'pending' and drop_player_id = any(p_players_a || p_players_b);

  insert into transactions (league_id, type, fantasy_team_id, details, created_by)
  values (p_league, 'trade', p_team_a,
          jsonb_build_object('team_a', p_team_a, 'gave', p_players_a, 'team_b', p_team_b, 'got', p_players_b, 'week', v_week),
          auth.uid());
end $$;

-- ============================================================
-- Playoffs
-- ============================================================
-- Called when week 8 (regular season end) is finalized.
create or replace function public.create_playoffs(p_league uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_n int; s uuid[];
begin
  select count(*) into v_n from fantasy_teams where league_id = p_league;
  select array_agg(fantasy_team_id order by rank) into s from league_standings(p_league);
  delete from matchups where league_id = p_league and is_playoff;
  if v_n >= 6 then
    -- Top 4: semifinals in week 9 (1 v 4, 2 v 3); final added after week 9.
    insert into matchups (league_id, week, home_team_id, away_team_id, is_playoff)
    values (p_league, 9, s[1], s[4], true), (p_league, 9, s[2], s[3], true);
  else
    -- Top 2: championship scored over weeks 9 + 10 combined.
    insert into matchups (league_id, week, home_team_id, away_team_id, is_playoff)
    values (p_league, 9, s[1], s[2], true), (p_league, 10, s[1], s[2], true);
  end if;
end $$;

-- Called when week 9 is finalized (6–8 team leagues): semifinal winners meet in week 10.
-- Ties go to the higher seed (the home team).
create or replace function public.create_final(p_league uuid)
returns void language plpgsql security definer set search_path = public as $$
declare w uuid[];
begin
  if (select count(*) from fantasy_teams where league_id = p_league) < 6 then return; end if;
  select array_agg(case when away_points > home_points then away_team_id else home_team_id end order by id)
    into w from matchups where league_id = p_league and week = 9 and is_playoff;
  if array_length(w, 1) = 2 then
    delete from matchups where league_id = p_league and week = 10 and is_playoff;
    insert into matchups (league_id, week, home_team_id, away_team_id, is_playoff)
    values (p_league, 10, w[1], w[2], true);
  end if;
end $$;

-- ============================================================
-- Finalize a week (admin): lock in scores everywhere, then set up what's next.
-- Safe to re-run after fixing a stat.
-- ============================================================
create or replace function public.finalize_week(p_season int, p_week int)
returns int language plpgsql security definer set search_path = public as $$
declare l record; n int := 0; v_reg int;
begin
  perform require_login();
  if not is_admin() then raise exception 'Only the admin can finalize weeks.'; end if;
  if p_week not between 1 and 10 then raise exception 'Week must be 1–10.'; end if;

  insert into stat_weeks (season, week, is_final) values (p_season, p_week, true)
  on conflict (season, week) do update set is_final = true;

  for l in select * from leagues where season = p_season and draft_status = 'done' loop
    update matchups m set
      home_points = team_week_total(m.home_team_id, p_week),
      away_points = team_week_total(m.away_team_id, p_week)
    where m.league_id = l.id and m.week = p_week;

    v_reg := (l.settings->>'regular_season_weeks')::int;
    if p_week = v_reg then
      perform create_playoffs(l.id);
    elsif p_week = v_reg + 1 then
      perform create_final(l.id);
    end if;
    if p_week < (l.settings->>'weeks')::int then
      perform compute_waiver_priority(l.id, p_week + 1);
    end if;
    n := n + 1;
  end loop;
  return n;
end $$;

-- Undo a finalization (admin), e.g. finalized the wrong week by mistake.
create or replace function public.unfinalize_week(p_season int, p_week int)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform require_login();
  if not is_admin() then raise exception 'Only the admin can do that.'; end if;
  update stat_weeks set is_final = false where season = p_season and week = p_week;
end $$;

-- Draft completion also sets week-1 waiver order (reverse draft order).
create or replace function public.after_draft_complete() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.draft_status = 'done' and old.draft_status <> 'done' then
    perform compute_waiver_priority(new.id, 1);
  end if;
  return new;
end $$;
drop trigger if exists leagues_after_draft on leagues;
create trigger leagues_after_draft after update of draft_status on leagues
  for each row execute function public.after_draft_complete();

-- Backfill: leagues already drafted get their week-1 order.
do $$ declare l record; begin
  for l in select id from leagues where draft_status = 'done' loop
    perform ensure_waiver_priority(l.id, league_current_week(l.id));
  end loop;
end $$;

-- ============================================================
-- Permissions
-- ============================================================
revoke execute on all functions in schema public from public, anon;
grant execute on function
  public.league_current_week(uuid),
  public.player_points(player_week_stats, jsonb),
  public.team_week_points(uuid, int),
  public.league_week_scores(uuid, int),
  public.league_standings(uuid),
  public.drop_player(uuid, int),
  public.submit_claim(uuid, int, int),
  public.cancel_claim(int),
  public.move_claim(int, int),
  public.process_waivers(uuid),
  public.commish_trade(uuid, uuid, int[], uuid, int[]),
  public.finalize_week(int, int),
  public.unfinalize_week(int, int)
to authenticated;
revoke execute on function
  public.clear_from_lineups(uuid, int, int, int),
  public.team_week_total(uuid, int),
  public.compute_waiver_priority(uuid, int),
  public.ensure_waiver_priority(uuid, int),
  public.roster_change_error(uuid, int[], int[]),
  public.process_all_waivers(),
  public.run_waivers(uuid),
  public.create_playoffs(uuid),
  public.create_final(uuid),
  public.after_draft_complete()
from authenticated;
