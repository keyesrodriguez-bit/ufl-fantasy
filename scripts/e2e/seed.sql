-- Demo league for scripts/e2e/start.mjs: week 1 final last week; in week 2 one game has kicked off
-- and three haven't. Friend's team just dropped a player.
grant usage on schema public, auth to anon, authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;  -- Supabase's default; RLS still applies
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'keyes@demo.test'), ('00000000-0000-0000-0000-0000000000b1', 'friend@demo.test');
update profiles set is_admin = true where id = '00000000-0000-0000-0000-0000000000a1';
delete from ufl_games where season = 2026; delete from stat_weeks where season = 2026;
insert into ufl_games (season, week, home_team_id, away_team_id, kickoff_at)
select 2026, w, min(id) filter (where rn = 2 * g - 1), min(id) filter (where rn = 2 * g),
       case when w = 2 and g = 1 then now() - interval '1 hour' else now() + (w - 2) * interval '8 days' + interval '1 day' end
from (select id, row_number() over (order by id) rn from ufl_teams where season = 2026) x, generate_series(1, 4) g, generate_series(1, 3) w
group by w, g;
do $$
declare a uuid := '00000000-0000-0000-0000-0000000000a1'; b uuid := '00000000-0000-0000-0000-0000000000b1'; lg uuid; t record; r record;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', a)::text, true);
  lg := create_league('Demo League', 2026, 4, 'Keyes Team');
  perform set_config('request.jwt.claims', json_build_object('sub', b)::text, true);
  perform join_league((select invite_code from leagues where id = lg), 'Friend Team');
  perform set_config('request.jwt.claims', json_build_object('sub', a)::text, true);
  perform add_unclaimed_team(lg, 'CPU One'); perform add_unclaimed_team(lg, 'CPU Two');
  insert into stat_weeks (season, week, is_final) values (2026, 1, true);
  perform generate_schedule(lg);
  update leagues set draft_status = 'done' where id = lg;
  for t in select id, row_number() over (order by name desc) - 1 as n from fantasy_teams where league_id = lg loop
    for r in select * from (values ('QB', 1), ('RB', 3), ('WR', 3), ('TE', 2), ('K', 1), ('DST', 1)) v(pos, n) loop
      insert into roster_spots (league_id, fantasy_team_id, player_id, acquired_via)
      select lg, t.id, p.id, 'draft' from players p where p.season = 2026 and p.position::text = r.pos
      order by md5(p.id::text) offset t.n * r.n limit r.n;
    end loop;
  end loop;
  perform set_config('request.jwt.claims', json_build_object('sub', b)::text, true);
  perform drop_player(f.id, (select rs.player_id from roster_spots rs join players p on p.id = rs.player_id
                             where rs.fantasy_team_id = f.id and p.position in ('RB', 'WR', 'TE') and not player_locked(p.id, 2026, 2) order by p.id limit 1))
  from fantasy_teams f where f.league_id = lg and f.name = 'Friend Team';
end $$;
