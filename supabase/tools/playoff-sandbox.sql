-- Live end-to-end check of a full season + playoffs WITHOUT touching real leagues.
-- Builds a throwaway season 2098: copies of the 2026 UFL teams and test players, a 6-team
-- league ("Playoff Sandbox 2098", all teams unclaimed, run by the admin), 12-man rosters,
-- lineups, made-up stats for weeks 1–10, and finalizes every week (so playoffs + final run
-- through the real finalize_week()). Open the league in the app to look at it.
-- Remove everything with supabase/tools/playoff-sandbox-cleanup.sql.
-- Run in the Supabase SQL editor. Refuses to run twice.
do $$
declare
  v_admin uuid;
  v_league uuid := gen_random_uuid();
  v_team uuid;
  k int; w int;
begin
  select id into v_admin from profiles where is_admin order by created_at limit 1;
  if v_admin is null then raise exception 'No admin profile.'; end if;
  if exists (select 1 from leagues where season = 2098) or exists (select 1 from players where season = 2098) then
    raise exception 'Season 2098 already has data. Run playoff-sandbox-cleanup.sql first.';
  end if;
  -- Act as the admin for finalize_week() (this transaction only).
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);

  insert into ufl_teams (season, name, abbrev)
  select 2098, name, abbrev from ufl_teams where season = 2026;
  insert into players (season, full_name, position, kind, ufl_team_id, is_test)
  select 2098, p.full_name, p.position, p.kind, t98.id, true
  from players p
  join ufl_teams t26 on t26.id = p.ufl_team_id
  join ufl_teams t98 on t98.season = 2098 and t98.abbrev = t26.abbrev
  where p.season = 2026 and (p.is_test or p.kind = 'team_unit');

  insert into leagues (id, name, season, commissioner_id, invite_code, max_teams, settings, scoring)
  values (v_league, 'Playoff Sandbox 2098', 2098, v_admin, 'SANDBOX98', 6, default_settings(), default_scoring());

  for k in 1..6 loop
    insert into fantasy_teams (league_id, owner_id, name, draft_slot)
    values (v_league, null, (array['Sandbox Sharks','Sandbox Storm','Sandbox Kings','Sandbox Comets','Sandbox Bolts','Sandbox Owls'])[k], k)
    returning id into v_team;
    -- 12 players: 1 QB, 3 RB, 4 WR, 2 TE, 1 K, 1 DST (team k takes the k-th slice of each position).
    insert into roster_spots (league_id, fantasy_team_id, player_id, acquired_via)
    select v_league, v_team, id, 'draft' from (
      select id, position, row_number() over (partition by position order by id) as rn
      from players where season = 2098
    ) p
    where (p.position = 'QB' and p.rn = k) or (p.position = 'K' and p.rn = k) or (p.position = 'DST' and p.rn = k)
       or (p.position = 'RB' and p.rn between 3 * k - 2 and 3 * k)
       or (p.position = 'WR' and p.rn between 4 * k - 3 and 4 * k)
       or (p.position = 'TE' and p.rn between 2 * k - 1 and 2 * k);
    -- Lineup every week: QB, RB, WR1, WR2, TE, FLEX (2nd RB), K, DST.
    for w in 1..10 loop
      insert into lineups (fantasy_team_id, week, slot, player_id)
      select v_team, w, s.slot, s.pid from (
        select case
                 when position = 'QB' then 'QB' when position = 'K' then 'K' when position = 'DST' then 'DST'
                 when position = 'RB' and rn = 1 then 'RB' when position = 'RB' and rn = 2 then 'FLEX'
                 when position = 'WR' and rn = 1 then 'WR1' when position = 'WR' and rn = 2 then 'WR2'
                 when position = 'TE' and rn = 1 then 'TE' end as slot,
               id as pid
        from (select p.id, p.position, row_number() over (partition by p.position order by p.id) as rn
              from roster_spots r join players p on p.id = r.player_id where r.fantasy_team_id = v_team) x
      ) s where s.slot is not null;
    end loop;
  end loop;

  perform generate_schedule(v_league);
  update leagues set draft_status = 'done' where id = v_league;

  -- Made-up but believable stats for every 2098 player, weeks 1–10 (deterministic).
  insert into player_week_stats (player_id, season, week, pass_yds, pass_td, pass_int, rush_yds, rush_td,
                                 rec, rec_yds, rec_td, pat_made, fg_0_39, fg_40_49, fg_missed,
                                 sacks, def_int, points_allowed)
  select p.id, 2098, w.w,
    case when p.position = 'QB' then 150 + h % 200 else 0 end,
    case when p.position = 'QB' then h % 4 else 0 end,
    case when p.position = 'QB' then (h / 7) % 2 else 0 end,
    case when p.position = 'QB' then (h / 3) % 30 when p.position = 'RB' then 20 + h % 100 else 0 end,
    case when p.position = 'RB' then (h / 5) % 2 else 0 end,
    case when p.position = 'RB' then (h / 11) % 5 when p.position = 'WR' then 1 + h % 8 when p.position = 'TE' then h % 6 else 0 end,
    case when p.position = 'RB' then (h / 13) % 40 when p.position = 'WR' then 10 + h % 110 when p.position = 'TE' then h % 70 else 0 end,
    case when p.position = 'WR' then (h / 17) % 2 when p.position = 'TE' then (h / 19) % 3 / 2 else 0 end,
    case when p.position = 'K' then h % 5 else 0 end,
    case when p.position = 'K' then (h / 3) % 3 else 0 end,
    case when p.position = 'K' then (h / 7) % 2 else 0 end,
    case when p.position = 'K' then (h / 23) % 3 / 2 else 0 end,
    case when p.position = 'DST' then (h / 3) % 5 else 0 end,
    case when p.position = 'DST' then (h / 7) % 3 else 0 end,
    case when p.position = 'DST' then 7 + h % 28 end
  from players p
  cross join generate_series(1, 10) as w(w)
  cross join lateral (select abs(hashtext(p.id::text || '-' || w.w)) as h) hh
  where p.season = 2098;

  for w in 1..10 loop perform finalize_week(2098, w); end loop;
end $$;

-- What happened (one row): standings, playoff games, champion.
select
  (select string_agg(format('%s. %s %s-%s-%s (%s PF)', s.rank, t.name, s.wins, s.losses, s.ties, s.points_for), ' · ' order by s.rank)
     from leagues l, league_standings(l.id) s join fantasy_teams t on t.id = s.fantasy_team_id
    where l.season = 2098) as standings,
  (select string_agg(format('Wk %s: %s %s – %s %s', m.week, h.name, m.home_points, a.name, m.away_points), ' · ' order by m.week, m.id)
     from matchups m join leagues l on l.id = m.league_id join fantasy_teams h on h.id = m.home_team_id
     join fantasy_teams a on a.id = m.away_team_id
    where l.season = 2098 and m.is_playoff) as playoffs;
