-- UFL Fantasy — 023: free agents can be added right away; waivers are only for players who
-- already played or were just dropped. (Keyes, Dec 22. Replaces "every add is a claim".)
--   * His game this week has kicked off → on waivers until Wednesday's run (13:00 UTC = 9 AM ET
--     in season). If the week isn't final by then, his claims run as soon as it is.
--   * Another team dropped him in the last 24 hours → on waivers until the 24 hours are up, then
--     the best claim gets him (worst team first). The team that dropped him can take him back.
--   * Anyone else is a free agent: add_free_agent() puts him on the team immediately.
-- Run AFTER 022, then 023b (cron). Safe to re-run.

-- The first Wednesday 13:00 UTC after a moment. Keep in step with the 'ufl-waivers' cron job.
create or replace function public.next_waiver_run(p_after timestamptz) returns timestamptz
language sql immutable set search_path = public as $$
  select case when r > p_after then r else r + interval '7 days' end
  from (select (date_trunc('week', p_after at time zone 'UTC') + interval '2 days 13 hours') at time zone 'UTC' as r) x;
$$;

-- Everyone who can't be added right now by p_team. locked = his game in the league's current week
-- has started. clears_at = when his waivers end; for a locked player that can be in the past, which
-- means "as soon as the week is final". Players not listed are free agents (or safely on a roster).
create or replace function public.waiver_wire(p_league uuid, p_team uuid, p_player int default null)
returns table (player_id int, clears_at timestamptz, locked boolean, dropped boolean)
language sql stable security definer set search_path = public as $$
  with l as (
    select id, season, league_current_week(id) as w from leagues where id = p_league
  ), wk as (  -- this week and last week, with the run that follows each one's last game
    select g.week, next_waiver_run(max(g.kickoff_at)) as run_at
    from ufl_games g, l where g.season = l.season and g.week in (l.w, l.w - 1) group by g.week
  ), played as (
    select p.id, max(wk.run_at) as run_at, bool_or(g.week = l.w) as locked
    from l
    join ufl_games g on g.season = l.season and g.week in (l.w, l.w - 1) and g.kickoff_at <= now()
    join wk on wk.week = g.week
    join players p on p.season = l.season and p.ufl_team_id in (g.home_team_id, g.away_team_id)
    where (p_player is null or p.id = p_player) and (g.week = l.w or wk.run_at > now())
    group by p.id
  ), dropped as (
    select x.player_id as id, max(x.created_at) + interval '24 hours' as until
    from transactions x
    where x.league_id = p_league and x.type = 'drop' and x.created_at > now() - interval '24 hours'
      and (p_player is null or x.player_id = p_player)
      and x.fantasy_team_id is distinct from p_team
    group by x.player_id
  )
  select coalesce(a.id, d.id), greatest(a.run_at, d.until), coalesce(a.locked, false), d.id is not null
  from played a full join dropped d on d.id = a.id;
$$;

-- What the app reads: members only.
create or replace function public.league_waiver_wire(p_league uuid, p_team uuid)
returns table (player_id int, clears_at timestamptz, locked boolean, dropped boolean)
language plpgsql stable security definer set search_path = public as $$
begin
  perform require_login();
  if not is_league_member(p_league) then raise exception 'You''re not in this league.'; end if;
  return query select * from waiver_wire(p_league, p_team);
end $$;

-- Why "+p_add / -p_drop" breaks the roster limits, in plain English, or null. (Was inside submit_claim.)
create or replace function public.add_error(p_team uuid, p_add int, p_drop int)
returns text language plpgsql stable security definer set search_path = public as $$
declare v_settings jsonb; v_err text; v_pos text; v_max int; v_have int;
begin
  v_err := roster_change_error(p_team, case when p_drop is null then '{}'::int[] else array[p_drop] end, array[p_add]);
  if v_err is null then return null; end if;
  select l.settings into v_settings from leagues l join fantasy_teams t on t.league_id = l.id where t.id = p_team;
  select position::text into v_pos from players where id = p_add;
  v_max := (v_settings->'position_max'->>v_pos)::int;
  select count(*) into v_have from roster_spots rs join players p on p.id = rs.player_id
    where rs.fantasy_team_id = p_team and p.position::text = v_pos;
  if v_max is not null and v_have >= v_max then
    if v_max = 1 then
      return format('You already have a %s (limit 1). To add this %s, drop your %s.', v_pos, v_pos, v_pos);
    end if;
    return format('You already have %s %s (limit %s). To add this %s, drop one of them.', v_have, v_pos, v_max, v_pos);
  elsif p_drop is null then
    return format('Your roster is full (%s players). Choose someone to drop.', v_settings->>'roster_size');
  end if;
  return v_err;
end $$;

-- Does the move. p_via = 'waiver' or 'free_agent'. Both log a 'waiver_add' (what past rosters and
-- the activity feed read); details.via tells them apart.
create or replace function public.execute_add(p_league uuid, p_team uuid, p_add int, p_drop int, p_season int, p_week int, p_via text, p_claim int)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_drop is not null then
    delete from roster_spots where fantasy_team_id = p_team and player_id = p_drop;
    -- New player takes the dropped player's lineup slot where his position fits (008).
    perform inherit_lineup_slots(p_team, p_drop, p_add, p_season, p_week);
    perform clear_from_lineups(p_team, p_drop, p_season, p_week);
    insert into transactions (league_id, type, fantasy_team_id, player_id, details, created_by)
    values (p_league, 'drop', p_team, p_drop, jsonb_build_object('week', p_week, 'via', p_via), auth.uid());
  end if;
  insert into roster_spots (league_id, fantasy_team_id, player_id, acquired_via) values (p_league, p_team, p_add, p_via);
  insert into transactions (league_id, type, fantasy_team_id, player_id, details, created_by)
  values (p_league, 'waiver_add', p_team, p_add,
          jsonb_strip_nulls(jsonb_build_object('week', p_week, 'via', p_via, 'claim', p_claim)), auth.uid());
end $$;

-- Same as 020, except a claim only runs once its player clears waivers.
-- p_early (the commissioner's "Run waivers now") skips that wait, but never a started game.
drop function if exists public.run_waivers(uuid);
create or replace function public.run_waivers(p_league uuid, p_early boolean default false)
returns int language plpgsql security definer set search_path = public as $$
declare
  c_wait constant text := 'Waiting: the player to drop is locked until the week is final';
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
  perform carry_claims(p_league);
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
        -- Drop player gone → invalid
        if c.drop_player_id is not null and not exists (
             select 1 from roster_spots where fantasy_team_id = c.fantasy_team_id and player_id = c.drop_player_id) then
          update waiver_claims set status = 'invalid', processed_at = now(), note = 'The player to drop is no longer on the roster' where id = c.id;
          continue;
        end if;
        -- Not off waivers yet: leave the claim alone.
        if exists (select 1 from waiver_wire(p_league, c.fantasy_team_id, c.add_player_id) w where w.locked or not p_early) then
          continue;
        end if;
        -- He's clear, but the player going out has already played: the claim waits for the week to be final.
        if c.drop_player_id is not null and player_locked(c.drop_player_id, v_league.season, v_week) then
          update waiver_claims set note = c_wait where id = c.id and note is distinct from c_wait;
          continue;
        end if;
        v_err := roster_change_error(c.fantasy_team_id,
                   case when c.drop_player_id is null then '{}'::int[] else array[c.drop_player_id] end,
                   array[c.add_player_id]);
        if v_err is not null then
          update waiver_claims set status = 'invalid', processed_at = now(), note = v_err where id = c.id;
          continue;
        end if;

        perform execute_add(p_league, c.fantasy_team_id, c.add_player_id, c.drop_player_id, v_league.season, v_week, 'waiver', c.id);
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

-- "Run waivers now": commissioner or admin only.
create or replace function public.process_waivers(p_league uuid)
returns int language plpgsql security definer set search_path = public as $$
begin
  perform require_login();
  if not exists (select 1 from leagues where id = p_league and commissioner_id = auth.uid()) and not is_admin() then
    raise exception 'Only the commissioner can run waivers.';
  end if;
  return run_waivers(p_league, true);
end $$;

-- Every 10 minutes (023b): claims on dropped players whose 24 hours are up.
create or replace function public.settle_waivers()
returns int language plpgsql security definer set search_path = public as $$
declare l record; n int := 0;
begin
  for l in select distinct c.league_id as id from waiver_claims c join leagues x on x.id = c.league_id
           where c.status = 'pending' and x.draft_status = 'done' loop
    n := n + run_waivers(l.id);
  end loop;
  return n;
end $$;

-- Add a free agent now.
create or replace function public.add_free_agent(p_team uuid, p_add int, p_drop int)
returns void language plpgsql security definer set search_path = public as $$
declare v_league leagues%rowtype; v_week int; v_err text;
begin
  perform require_login();
  if not can_manage_team(p_team) then raise exception 'That''s not your team.'; end if;
  -- The league row is the lock: two teams adding the same player go one after the other.
  select l.* into v_league from leagues l join fantasy_teams t on t.league_id = l.id where t.id = p_team for update of l;
  if v_league.draft_status <> 'done' then raise exception 'Roster moves open after the draft.'; end if;
  v_week := league_current_week(v_league.id);
  if exists (select 1 from stat_weeks where season = v_league.season and week = v_week and is_final) then
    raise exception 'The season is over, so rosters are closed.';
  end if;
  if not exists (select 1 from players where id = p_add and season = v_league.season) then
    raise exception 'That player isn''t in this league''s season.';
  end if;
  if exists (select 1 from players where id = p_add and status = 'released') then
    raise exception 'He''s been released by his UFL team, so he can''t be added.';
  end if;

  -- Claims that are due go first, so nobody can jump the line between a player clearing and the run.
  perform run_waivers(v_league.id);

  if exists (select 1 from roster_spots where league_id = v_league.id and player_id = p_add) then
    raise exception 'He''s already on a roster.';
  end if;
  if exists (select 1 from waiver_wire(v_league.id, p_team, p_add)) then
    raise exception 'He''s on waivers now, so you need to put in a claim. Go back to Players and tap Claim.';
  end if;
  if p_drop is not null then
    if not exists (select 1 from roster_spots where fantasy_team_id = p_team and player_id = p_drop) then
      raise exception 'The player you''re dropping isn''t on your roster.';
    end if;
    if player_locked(p_drop, v_league.season, v_week) then
      raise exception 'The player you''re dropping has already played this week. Pick someone who hasn''t.';
    end if;
  end if;
  v_err := add_error(p_team, p_add, p_drop);
  if v_err is not null then raise exception '%', v_err; end if;

  perform execute_add(v_league.id, p_team, p_add, p_drop, v_league.season, v_week, 'free_agent', null);
  update waiver_claims set status = 'cancelled', processed_at = now(),
         note = case when add_player_id = p_add then 'You added him as a free agent' else 'Drop player was released' end
    where fantasy_team_id = p_team and status = 'pending' and (add_player_id = p_add or drop_player_id = p_drop);
end $$;

-- Claims are only for players on waivers.
create or replace function public.submit_claim(p_team uuid, p_add int, p_drop int)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_league leagues%rowtype;
  v_week int;
  v_rank int;
  v_err text;
begin
  perform require_login();
  if not can_manage_team(p_team) then raise exception 'That''s not your team.'; end if;
  select l.* into v_league from leagues l join fantasy_teams t on t.league_id = l.id where t.id = p_team;
  if v_league.draft_status <> 'done' then raise exception 'Waivers open after the draft.'; end if;
  if not exists (select 1 from players where id = p_add and season = v_league.season) then
    raise exception 'That player isn''t in this league''s season.';
  end if;
  if exists (select 1 from players where id = p_add and status = 'released') then
    raise exception 'He''s been released by his UFL team, so he can''t be added.';
  end if;
  if exists (select 1 from roster_spots where league_id = v_league.id and player_id = p_add) then
    raise exception 'He''s already on a roster.';
  end if;
  if not exists (select 1 from waiver_wire(v_league.id, p_team, p_add)) then
    raise exception 'He''s a free agent, so no claim is needed. Go back to Players and tap Add.';
  end if;
  if p_drop is not null and not exists (select 1 from roster_spots where fantasy_team_id = p_team and player_id = p_drop) then
    raise exception 'The player you''re dropping isn''t on your roster.';
  end if;
  v_err := add_error(p_team, p_add, p_drop);
  if v_err is not null then raise exception '%', v_err; end if;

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

-- Same as 020, plus: when a week is finalized after its Wednesday run, its claims run right away.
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
    perform run_waivers(l.id);  -- carries claims over first; players still on waivers stay put
    n := n + 1;
  end loop;
  return n;
end $$;

revoke execute on function public.next_waiver_run(timestamptz) from public, anon, authenticated;
revoke execute on function public.waiver_wire(uuid, uuid, int) from public, anon, authenticated;
revoke execute on function public.add_error(uuid, int, int) from public, anon, authenticated;
revoke execute on function public.execute_add(uuid, uuid, int, int, int, int, text, int) from public, anon, authenticated;
revoke execute on function public.run_waivers(uuid, boolean) from public, anon, authenticated;
revoke execute on function public.settle_waivers() from public, anon, authenticated;
revoke execute on function public.league_waiver_wire(uuid, uuid) from public, anon;
revoke execute on function public.add_free_agent(uuid, int, int) from public, anon;
revoke execute on function public.submit_claim(uuid, int, int) from public, anon;
revoke execute on function public.process_waivers(uuid) from public, anon;
revoke execute on function public.finalize_week(int, int) from public, anon;
grant execute on function public.league_waiver_wire(uuid, uuid) to authenticated;
grant execute on function public.add_free_agent(uuid, int, int) to authenticated;
grant execute on function public.submit_claim(uuid, int, int) to authenticated;
grant execute on function public.process_waivers(uuid) to authenticated;
grant execute on function public.finalize_week(int, int) to authenticated;

select 'ok' as "023 applied";
