-- 014: finalized weeks' lineups are frozen; saves carry forward only into open weeks;
-- ops_health() counts the last waiver run's claims. Runs on the full schema (scripts/sql-full.mjs).
create schema t;
create function t.eq(actual anycompatible, expected anycompatible, label text) returns void
language plpgsql as $$
begin
  if actual is distinct from expected then raise exception 'FAIL %: expected %, got %', label, expected, actual; end if;
end $$;

do $$
declare
  v_admin uuid := gen_random_uuid(); v_owner uuid := gen_random_uuid();
  v_league uuid := gen_random_uuid(); v_team uuid; v_other uuid;
  v_qb1 int; v_qb2 int; v_k int; v_k2 int; v_err text;
  v_job bigint; v_h jsonb;
begin
  insert into auth.users (id, email) values (v_admin, 'admin@lineup.test'), (v_owner, 'owner@lineup.test');
  update profiles set is_admin = true where id = v_admin;

  -- A 4-team league in fake season 2097; our team has 2 QBs and 2 Ks (no games loaded, so nothing locks).
  insert into leagues (id, name, season, commissioner_id, invite_code, max_teams, settings, scoring)
  values (v_league, 'Lineup Test', 2097, v_admin, 'LINEUP97', 4, default_settings(), default_scoring());
  insert into fantasy_teams (league_id, owner_id, name, draft_slot) values (v_league, v_owner, 'Mine', 1) returning id into v_team;
  insert into fantasy_teams (league_id, owner_id, name, draft_slot) values (v_league, null, 'Other', 2) returning id into v_other;
  insert into fantasy_teams (league_id, owner_id, name, draft_slot) values (v_league, null, 'Three', 3), (v_league, null, 'Four', 4);
  select id into v_qb1 from players where position = 'QB' order by id limit 1;
  select id into v_qb2 from players where position = 'QB' order by id offset 1 limit 1;
  select id into v_k  from players where position = 'K' order by id limit 1;
  select id into v_k2 from players where position = 'K' order by id offset 1 limit 1;
  insert into roster_spots (league_id, fantasy_team_id, player_id, acquired_via)
  values (v_league, v_team, v_qb1, 'draft'), (v_league, v_team, v_qb2, 'draft'),
         (v_league, v_team, v_k, 'draft'), (v_league, v_team, v_k2, 'draft');
  perform generate_schedule(v_league);
  update leagues set draft_status = 'done' where id = v_league;

  -- As the owner: set week 1 (carries to all 10 weeks).
  perform set_config('request.jwt.claims', json_build_object('sub', v_owner)::text, true);
  perform set_lineup(v_team, 1, jsonb_build_object('QB', v_qb1, 'K', v_k));
  perform t.eq((select count(*) from lineups where fantasy_team_id = v_team and slot = 'QB' and player_id = v_qb1)::int, 10, 'carried to 10 weeks');

  -- Admin finalizes weeks 1 and 2.
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin)::text, true);
  perform finalize_week(2097, 1);
  perform finalize_week(2097, 2);

  -- Owner tries to change week 2 (final): refused, nothing changes anywhere.
  perform set_config('request.jwt.claims', json_build_object('sub', v_owner)::text, true);
  begin
    perform set_lineup(v_team, 2, jsonb_build_object('QB', v_qb2, 'K', v_k));
    v_err := 'no error';
  exception when others then v_err := sqlerrm;
  end;
  perform t.eq(v_err, 'Week 2 is final, so its lineup can''t change.', 'final week refused');
  perform t.eq((select count(*) from lineups where fantasy_team_id = v_team and slot = 'QB' and player_id = v_qb1)::int, 10, 'nothing changed');

  -- Week 3 (open) works and carries forward to 3–10 only.
  perform set_lineup(v_team, 3, jsonb_build_object('QB', v_qb2, 'K', v_k2));
  perform t.eq((select string_agg(week || ':' || player_id, ',' order by week) from lineups where fantasy_team_id = v_team and slot = 'QB'),
               (select string_agg(g.wk || ':' || case when g.wk <= 2 then v_qb1 else v_qb2 end, ',' order by g.wk) from generate_series(1, 10) g(wk)),
               'weeks 1-2 keep QB1, 3-10 get QB2');

  -- Out-of-order final (week 5 final while 3-4 open): a week-3 save skips week 5.
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin)::text, true);
  perform finalize_week(2097, 5);
  perform set_config('request.jwt.claims', json_build_object('sub', v_owner)::text, true);
  perform set_lineup(v_team, 3, jsonb_build_object('QB', v_qb1, 'K', v_k));
  perform t.eq((select player_id from lineups where fantasy_team_id = v_team and slot = 'QB' and week = 5), v_qb2, 'final week 5 untouched');
  perform t.eq((select player_id from lineups where fantasy_team_id = v_team and slot = 'QB' and week = 6), v_qb1, 'week 6 updated');
  perform t.eq((select count(*) from lineups where fantasy_team_id = v_team and slot = 'K')::int, 10, 'one K per week, no gaps');

  -- ops_health: claims processed during the last cron run are counted.
  select jobid into v_job from cron.job where jobname = 'ufl-waivers';
  insert into cron.job_run_details (jobid, status, return_message, start_time, end_time)
  values (v_job, 'succeeded', '1 row', now() - interval '2 minutes', now() - interval '2 minutes' + interval '3 seconds');
  insert into waiver_claims (league_id, fantasy_team_id, week, add_player_id, team_rank, status, processed_at)
  select v_league, v_other, 6, p.id, row_number() over (), s, now() - interval '2 minutes' + interval '1 second'
  from (values ('won'::claim_status), ('won'), ('lost'), ('invalid')) v(s)
  cross join lateral (select id from players where position = 'RB' order by id limit 1) p;
  -- An older claim outside the run's window doesn't count.
  insert into waiver_claims (league_id, fantasy_team_id, week, add_player_id, team_rank, status, processed_at)
  select v_league, v_other, 6, id, 9, 'won', now() - interval '3 days' from players where position = 'WR' order by id limit 1;
  v_h := ops_health();
  perform t.eq(v_h #>> '{last_waiver_run,claims}', '{"won": 2, "lost": 1, "invalid": 1}', 'health claim counts');
  perform t.eq(v_h #>> '{last_waiver_run,status}', 'succeeded', 'health status');
end $$;

drop schema t cascade;
select 'lineups + health: passed' as result;
