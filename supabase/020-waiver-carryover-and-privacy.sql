-- UFL Fantasy — 020: waiver claims survive the end of a week, and stay private. (Dec 21 review)
--   1. A claim submitted before the week was finalized (say Sunday night) kept the old week number,
--      so no waiver run ever looked at it again. Pending claims now move to the league's current
--      week when a week is finalized (and at the start of every run, which rescues stranded ones).
--   2. If the week wasn't final by the Wed/Thu/Fri run, claims with a locked player were marked
--      invalid for good. They now stay pending until the week is final.
--   3. Any league member could read other teams' claims through the API. Now only whoever runs
--      the team can. (Won claims still show in League activity, which reads transactions.)
--   4. Released players can't be claimed.
-- Run AFTER 019. Safe to re-run.

-- Move a league's pending claims to its current week, keeping each team's order: claims already
-- in the current week first, then older ones. Exact repeats are cancelled.
create or replace function public.carry_claims(p_league uuid)
returns int language plpgsql security definer set search_path = public as $$
declare v_week int; c record; v_rank int; n int := 0;
begin
  v_week := league_current_week(p_league);
  for c in select * from waiver_claims
           where league_id = p_league and status = 'pending' and week <> v_week
           order by fantasy_team_id, week, team_rank loop
    if exists (select 1 from waiver_claims x
               where x.fantasy_team_id = c.fantasy_team_id and x.week = v_week and x.status = 'pending'
                 and x.add_player_id = c.add_player_id and x.drop_player_id is not distinct from c.drop_player_id) then
      update waiver_claims set status = 'cancelled', processed_at = now(), note = 'Same as another claim' where id = c.id;
      continue;
    end if;
    select coalesce(max(team_rank), 0) + 1 into v_rank from waiver_claims
      where fantasy_team_id = c.fantasy_team_id and week = v_week;
    update waiver_claims set week = v_week, team_rank = v_rank, note = null where id = c.id;
    n := n + 1;
  end loop;
  return n;
end $$;

-- Same as 008, except for the carry-over and locked claims staying pending.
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
        -- Drop player gone, or anyone locked → invalid
        if c.drop_player_id is not null and not exists (
             select 1 from roster_spots where fantasy_team_id = c.fantasy_team_id and player_id = c.drop_player_id) then
          update waiver_claims set status = 'invalid', processed_at = now(), note = 'The player to drop is no longer on the roster' where id = c.id;
          continue;
        end if;
        if player_locked(c.add_player_id, v_league.season, v_week)
           or (c.drop_player_id is not null and player_locked(c.drop_player_id, v_league.season, v_week)) then
          -- Not his fault: the week just isn't final yet. Keep the claim; it moves to the next
          -- week when this one is finalized (carry_claims) and runs then.
          update waiver_claims set note = 'Waiting: a player in this claim is locked until the week is final' where id = c.id;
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
          -- New player takes the dropped player's lineup slot where his position fits (Dec 7 dry-run fix).
          perform inherit_lineup_slots(c.fantasy_team_id, c.drop_player_id, c.add_player_id, v_league.season, v_week);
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

-- Same as 006, plus the carry-over.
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
    perform carry_claims(l.id);
    n := n + 1;
  end loop;
  return n;
end $$;

-- Released players can't be claimed. Only checked for signed-in users, so restoring a backup isn't blocked.
create or replace function public.claim_player_active() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and new.status = 'pending'
     and exists (select 1 from players where id = new.add_player_id and status = 'released') then
    raise exception 'He''s been released by his UFL team, so he can''t be added.';
  end if;
  return new;
end $$;
drop trigger if exists claims_player_active on waiver_claims;
create trigger claims_player_active before insert on waiver_claims
  for each row execute function public.claim_player_active();

-- Claims are private to the team (the commissioner sees unclaimed teams' claims).
drop policy if exists "members read" on waiver_claims;
drop policy if exists "own team read" on waiver_claims;
create policy "own team read" on waiver_claims for select to authenticated using (can_manage_team(fantasy_team_id));
grant execute on function public.can_manage_team(uuid) to authenticated;

revoke execute on function public.carry_claims(uuid) from public, anon, authenticated;
revoke execute on function public.run_waivers(uuid) from public, anon, authenticated;
revoke execute on function public.claim_player_active() from public, anon, authenticated;
revoke execute on function public.finalize_week(int, int) from public, anon;
grant execute on function public.finalize_week(int, int) to authenticated;

-- Rescue claims that are already stranded.
do $$ declare l record; begin
  for l in select id from leagues where draft_status = 'done' loop perform carry_claims(l.id); end loop;
end $$;

select 'ok' as "020 applied";
