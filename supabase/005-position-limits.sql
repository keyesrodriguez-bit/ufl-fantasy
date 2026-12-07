-- UFL Fantasy — roster position limits (Keyes, Dec 7 2026)
-- Max per team: QB 1, RB 4, WR 5, TE 3, K 1, DST 1.
-- Run AFTER 003-phase2-leagues-draft-lineups.sql.

-- New leagues get the new limits.
create or replace function public.default_settings() returns jsonb
language sql immutable as $$
  select jsonb_build_object(
    'starters', jsonb_build_array('QB','RB','WR1','WR2','TE','FLEX','K','DST'),
    'bench', 4,
    'roster_size', 12,
    'position_max', jsonb_build_object('QB',1,'RB',4,'WR',5,'TE',3,'K',1,'DST',1),
    'weeks', 10,
    'regular_season_weeks', 8,
    'playoff_teams_6_to_8', 4,
    'playoff_teams_4_to_5', 2,
    'waiver_runs_et', jsonb_build_array('Wed 09:00','Thu 09:00','Fri 09:00')
  );
$$;

-- Existing leagues get them too.
update leagues
set settings = jsonb_set(settings, '{position_max}',
                         '{"QB":1,"RB":4,"WR":5,"TE":3,"K":1,"DST":1}'::jsonb);

-- Enforce a max for every position (was only QB/K/DST).
create or replace function public.pick_is_legal(p_team uuid, p_pos fantasy_pos, p_picks_left_after int, p_settings jsonb)
returns text language plpgsql stable security definer set search_path = public as $$
declare
  c record;
  v_max int;
  v_have int;
  need int;
  skill_need int;
begin
  select
    count(*) filter (where p.position = 'QB')  + (p_pos = 'QB')::int  as qb,
    count(*) filter (where p.position = 'K')   + (p_pos = 'K')::int   as k,
    count(*) filter (where p.position = 'DST') + (p_pos = 'DST')::int as dst,
    count(*) filter (where p.position = 'RB')  + (p_pos = 'RB')::int  as rb,
    count(*) filter (where p.position = 'WR')  + (p_pos = 'WR')::int  as wr,
    count(*) filter (where p.position = 'TE')  + (p_pos = 'TE')::int  as te
  into c
  from roster_spots rs join players p on p.id = rs.player_id
  where rs.fantasy_team_id = p_team;

  v_max := (p_settings->'position_max'->>p_pos::text)::int;
  v_have := case p_pos when 'QB' then c.qb when 'K' then c.k when 'DST' then c.dst
                       when 'RB' then c.rb when 'WR' then c.wr when 'TE' then c.te end;
  if v_max is not null and v_have > v_max then
    return format('Teams can have at most %s %s.', v_max, p_pos);
  end if;

  -- Can the team still fill a legal starting lineup with the picks it has left?
  skill_need := greatest(
    greatest(0, 1 - c.rb) + greatest(0, 2 - c.wr) + greatest(0, 1 - c.te),
    5 - (c.rb + c.wr + c.te));
  need := greatest(0, 1 - c.qb) + greatest(0, 1 - c.k) + greatest(0, 1 - c.dst) + skill_need;
  if need > p_picks_left_after then
    return 'That pick would leave you unable to fill a full lineup (you still need a QB, K, DST, 1 RB, 2 WR, 1 TE and a FLEX).';
  end if;
  return null;
end $$;

revoke execute on function public.pick_is_legal(uuid, fantasy_pos, int, jsonb) from public, anon, authenticated;
