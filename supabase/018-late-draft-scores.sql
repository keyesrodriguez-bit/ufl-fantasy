-- UFL Fantasy — 018: leagues that draft AFTER a week was finalized get that week scored.
-- Bug (Dad test run, Dec 18, league "Tesy 2"): finalize_week() only scores leagues that are
-- already drafted. A league drafted later got its schedule built for weeks that were already
-- final, but those matchups never got stored scores. The matchups page fell back to live totals
-- (so the winner showed), but standings only count stored scores, so the win never counted.
-- Fix: building the schedule now catches up every already-final week, and a backfill fixes
-- leagues that are already affected. Run AFTER 017. Safe to re-run.

-- Score regular-season matchups in weeks that are final but have no stored score yet,
-- then do the rest of what finalize_week() would have done for this league.
create or replace function public.catch_up_final_weeks(p_league uuid)
returns int language plpgsql security definer set search_path = public as $$
declare v_n int; v_reg int; v_season int;
begin
  select (settings->>'regular_season_weeks')::int, season into v_reg, v_season from leagues where id = p_league;

  update matchups m set
    home_points = team_week_total(m.home_team_id, m.week),
    away_points = team_week_total(m.away_team_id, m.week)
  from stat_weeks sw
  where m.league_id = p_league and not m.is_playoff
    and sw.season = v_season and sw.week = m.week and sw.is_final
    and (m.home_points is null or m.away_points is null);
  get diagnostics v_n = row_count;

  -- Regular season already over: build the bracket (create_playoffs also scores final playoff weeks).
  if exists (select 1 from stat_weeks where season = v_season and week = v_reg and is_final)
     and not exists (select 1 from matchups where league_id = p_league and is_playoff) then
    perform create_playoffs(p_league);
  end if;

  if v_n > 0 then
    perform compute_waiver_priority(p_league, league_current_week(p_league));
  end if;
  return v_n;
end $$;

-- Same schedule as before (003), plus the catch-up at the end.
create or replace function public.generate_schedule(p_league uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_teams uuid[];
  v_n int; v_weeks int; v_rounds int;
  w int; i int; r int;
  a uuid; b uuid;
  v_rot uuid[];
begin
  select array_agg(id order by draft_slot) into v_teams from fantasy_teams where league_id = p_league;
  if array_length(v_teams, 1) % 2 = 1 then v_teams := v_teams || null::uuid; end if;  -- bye slot
  v_n := array_length(v_teams, 1);
  v_rounds := v_n - 1;
  select (settings->>'regular_season_weeks')::int into v_weeks from leagues where id = p_league;

  delete from matchups where league_id = p_league and not is_playoff;

  for w in 1..v_weeks loop
    r := (w - 1) % v_rounds;
    v_rot := array[v_teams[1]];
    for i in 0..v_n - 2 loop
      v_rot := v_rot || v_teams[2 + ((i + r) % (v_n - 1))];
    end loop;
    for i in 1..v_n / 2 loop
      a := v_rot[i]; b := v_rot[v_n + 1 - i];
      if a is not null and b is not null then
        if w % 2 = 0 then
          insert into matchups (league_id, week, home_team_id, away_team_id) values (p_league, w, b, a);
        else
          insert into matchups (league_id, week, home_team_id, away_team_id) values (p_league, w, a, b);
        end if;
      end if;
    end loop;
  end loop;

  -- Weeks already final when the draft finished (late draft): score them now.
  perform catch_up_final_weeks(p_league);
end $$;

revoke execute on function public.catch_up_final_weeks(uuid) from public, anon, authenticated;
revoke execute on function public.generate_schedule(uuid) from public, anon, authenticated;

-- Backfill: fix leagues that are already affected (e.g. "Tesy 2").
do $$ declare l record; begin
  for l in
    select distinct m.league_id as id
    from matchups m join leagues lg on lg.id = m.league_id
    join stat_weeks sw on sw.season = lg.season and sw.week = m.week and sw.is_final
    where lg.draft_status = 'done' and not m.is_playoff and (m.home_points is null or m.away_points is null)
  loop
    perform catch_up_final_weeks(l.id);
  end loop;
end $$;

select 'ok' as "018 applied";
