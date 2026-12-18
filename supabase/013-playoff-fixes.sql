-- UFL Fantasy — 013: playoff fixes (found by the full-season simulation, supabase/tests/playoffs.sql).
--   1. The final is hosted by the HIGHER remaining seed. Before, the winner of the 1-v-4 semi
--      always hosted, so a 4 seed that upset the 1 seed hosted the 2/3 winner and won a tied final.
--   2. Re-finalizing week 8 (or 9) after a stat fix no longer wipes playoff scores. The bracket is
--      rebuilt, then every playoff week that's already final is rescored and the final re-derived.
-- Run AFTER 012. Safe to re-run. Same function signatures, so existing grants stay.

-- Fill in scores for playoff games in weeks that are already final.
create or replace function public.score_final_playoff_weeks(p_league uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  update matchups m set
    home_points = team_week_total(m.home_team_id, m.week),
    away_points = team_week_total(m.away_team_id, m.week)
  from leagues l
  join stat_weeks sw on sw.season = l.season and sw.is_final
  where l.id = p_league and m.league_id = p_league and m.is_playoff and m.week = sw.week;
end $$;

-- Called when the last regular-season week is finalized (and again on any re-finalize).
create or replace function public.create_playoffs(p_league uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_n int; s uuid[]; v_reg int; v_season int;
begin
  select count(*) into v_n from fantasy_teams where league_id = p_league;
  select (settings->>'regular_season_weeks')::int, season into v_reg, v_season from leagues where id = p_league;
  select array_agg(fantasy_team_id order by rank) into s from league_standings(p_league);
  delete from matchups where league_id = p_league and is_playoff;
  if v_n >= 6 then
    -- Top 4: semifinals (1 v 4, 2 v 3), higher seed at home; final added after the semis.
    insert into matchups (league_id, week, home_team_id, away_team_id, is_playoff)
    values (p_league, v_reg + 1, s[1], s[4], true), (p_league, v_reg + 1, s[2], s[3], true);
  else
    -- Top 2: championship scored over both playoff weeks combined.
    insert into matchups (league_id, week, home_team_id, away_team_id, is_playoff)
    values (p_league, v_reg + 1, s[1], s[2], true), (p_league, v_reg + 2, s[1], s[2], true);
  end if;
  -- Stat fix after the playoffs started: keep their scores and the final in step.
  perform score_final_playoff_weeks(p_league);
  if exists (select 1 from stat_weeks where season = v_season and week = v_reg + 1 and is_final) then
    perform create_final(p_league);
  end if;
end $$;

-- Called when the semifinal week is finalized (6–8 team leagues).
-- Semi ties go to the higher seed (home). The final is hosted by the better remaining seed,
-- who also wins a tied final.
create or replace function public.create_final(p_league uuid)
returns void language plpgsql security definer set search_path = public as $$
declare w uuid[]; v_reg int;
begin
  if (select count(*) from fantasy_teams where league_id = p_league) < 6 then return; end if;
  select (settings->>'regular_season_weeks')::int into v_reg from leagues where id = p_league;
  select array_agg(x.winner order by st.rank) into w
  from (
    select case when m.away_points > m.home_points then m.away_team_id else m.home_team_id end as winner
    from matchups m where m.league_id = p_league and m.week = v_reg + 1 and m.is_playoff
      and m.home_points is not null and m.away_points is not null
  ) x
  join league_standings(p_league) st on st.fantasy_team_id = x.winner;
  delete from matchups where league_id = p_league and week = v_reg + 2 and is_playoff;
  if array_length(w, 1) = 2 then
    insert into matchups (league_id, week, home_team_id, away_team_id, is_playoff)
    values (p_league, v_reg + 2, w[1], w[2], true);
    perform score_final_playoff_weeks(p_league);
  end if;
end $$;

revoke execute on function public.score_final_playoff_weeks(uuid) from public, anon, authenticated;
revoke execute on function public.create_playoffs(uuid) from public, anon, authenticated;
revoke execute on function public.create_final(uuid) from public, anon, authenticated;

select 'ok' as "013 applied";
