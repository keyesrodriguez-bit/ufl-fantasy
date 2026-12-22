-- 020–022: claims carry over and stay private; automatic scoring; draft clock, queue, autopick.
create schema t;
create function t.eq(actual anycompatible, expected anycompatible, label text) returns void
language plpgsql as $$
begin
  if actual is distinct from expected then raise exception 'FAIL %: expected %, got %', label, expected, actual; end if;
end $$;
create function t.err(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return 'no error';
exception when others then return sqlerrm;
end $$;
create function t.login(u uuid) returns void language sql as $$
  select set_config('request.jwt.claims', case when u is null then '' else json_build_object('sub', u)::text end, true);
$$;
create function t.usr(p_email text) returns uuid language plpgsql as $$
declare v uuid := gen_random_uuid(); begin insert into auth.users (id, email) values (v, p_email); return v; end $$;
grant usage on schema t to authenticated;
grant select on waiver_claims, draft_queue, autoscore_log to authenticated;  -- Supabase grants these by default

-- ── Waivers ─────────────────────────────────────────────────────────────────
do $$
declare
  adm uuid := t.usr('adm@sr.test'); a uuid := t.usr('a@sr.test'); b uuid := t.usr('b@sr.test');
  lg uuid; ta uuid; tb uuid; q int[]; ta_team int; tb_team int;
begin
  update profiles set is_admin = true where id = adm;
  delete from ufl_games where season = 2026;
  select array_agg(id order by id) into q from (select id from players where season = 2026 and position = 'QB' order by id limit 6) x;
  -- Week 1 just kicked off (so its Wednesday run is still ahead), week 2 is next week, for every team.
  insert into ufl_games (season, week, home_team_id, away_team_id, kickoff_at)
  select 2026, w, min(id) filter (where rn = 2 * g - 1), min(id) filter (where rn = 2 * g),
         case w when 1 then now() - interval '1 second' else now() + interval '6 days' end
  from (select id, row_number() over (order by id) rn from ufl_teams where season = 2026) x,
       generate_series(1, 4) g, generate_series(1, 2) w group by w, g;

  perform t.login(a);
  lg := create_league('Waivers', 2026, 4, 'Team A');
  perform t.login(b);
  perform join_league((select invite_code from leagues where id = lg), 'Team B');
  perform t.login(a);
  perform add_unclaimed_team(lg, 'Team C'); perform add_unclaimed_team(lg, 'Team D');
  select id into ta from fantasy_teams where league_id = lg and name = 'Team A';
  select id into tb from fantasy_teams where league_id = lg and name = 'Team B';
  update leagues set draft_status = 'done' where id = lg;
  insert into roster_spots (league_id, fantasy_team_id, player_id, acquired_via) values (lg, ta, q[1], 'draft'), (lg, tb, q[2], 'draft');

  -- Two ranked claims from A before the week is final; a run now keeps them (used to be "invalid").
  perform submit_claim(ta, q[3], q[1]);
  perform submit_claim(ta, q[4], q[1]);
  perform t.eq(process_all_waivers(), 0, 'nothing awarded while locked');
  perform t.eq((select string_agg(status::text, ',') from waiver_claims where fantasy_team_id = ta), 'pending,pending', 'locked claims stay pending');

  -- Finalize: both move to week 2 in the same order (used to be stranded in week 1).
  perform t.login(adm);
  perform finalize_week(2026, 1);
  perform t.eq((select string_agg(week || ':' || add_player_id, ',' order by team_rank) from waiver_claims where fantasy_team_id = ta),
               '2:' || q[3] || ',2:' || q[4], 'claims carried in order');
  perform t.eq((select count(*)::int from waiver_claims where note is not null), 0, 'waiting note cleared');
  -- Re-finalizing changes nothing.
  perform finalize_week(2026, 1);
  perform t.eq((select count(*)::int from waiver_claims where week = 2 and status = 'pending'), 2, 're-finalize is harmless');

  -- Finalized before Wednesday: nothing runs yet. After Wednesday, the run awards #1; #2 then
  -- fails because its drop player is gone.
  perform t.eq(process_all_waivers(), 0, 'still on waivers until Wednesday');
  update ufl_games set kickoff_at = now() - interval '8 days' where season = 2026 and week = 1;
  perform t.eq(process_all_waivers(), 1, 'one awarded');
  perform t.eq((select string_agg(status::text, ',' order by team_rank) from waiver_claims where fantasy_team_id = ta), 'won,invalid', 'results');

  -- A stranded claim (made before 020) that repeats a current one is cancelled, not run twice.
  update ufl_games set kickoff_at = now() - interval '1 second' where season = 2026 and week = 1;
  perform t.login(b);
  perform submit_claim(tb, q[5], q[2]);
  insert into waiver_claims (league_id, fantasy_team_id, week, add_player_id, drop_player_id, team_rank)
  values (lg, tb, 1, q[5], q[2], 1), (lg, tb, 1, q[6], q[2], 2);
  perform carry_claims(lg);
  perform t.eq((select string_agg(status || ':' || add_player_id, ',' order by week, team_rank) from waiver_claims where fantasy_team_id = tb),
               'cancelled:' || q[5] || ',pending:' || q[5] || ',pending:' || q[6], 'duplicate cancelled, other kept');

  -- Released players can't be claimed.
  update players set status = 'released' where id = q[1];
  perform t.eq(t.err(format('select submit_claim(%L, %s, %s)', tb, q[1], q[2])),
               'He''s been released by his UFL team, so he can''t be added.', 'released refused');
  update players set status = 'active' where id = q[1];

  -- Privacy: A sees A's claims only; B sees B's.
  perform t.login(a);
  set local role authenticated;
  perform t.eq((select count(distinct fantasy_team_id)::int from waiver_claims), 1, 'A sees one team''s claims');
  perform t.eq((select count(*)::int from waiver_claims where fantasy_team_id = tb), 0, 'A can''t see B''s claims');
  perform t.login(b);
  perform t.eq((select count(*)::int from waiver_claims), 3, 'B sees B''s claims');
  reset role;
end $$;

-- ── Automatic scoring ───────────────────────────────────────────────────────
do $$
declare
  k text := 'test-private-key'; adm uuid; g1 int; g2 int; h int; aw int; h2 int; a2 int; qb int; wr int; other int; n int;
begin
  select id into adm from profiles where is_admin limit 1;
  perform t.login(adm);
  perform admin_set_push_keys(repeat('A', 87), encode(extensions.digest(k, 'sha256'), 'hex'));
  perform save_push_subscription('https://push.test/1', 'p', 'a');
  delete from ufl_games where season = 2026; delete from stat_weeks where season = 2026; delete from player_week_stats where season = 2026;
  select id into h from ufl_teams where season = 2026 order by id limit 1;
  select id into aw from ufl_teams where season = 2026 order by id offset 1 limit 1;
  select id into h2 from ufl_teams where season = 2026 order by id offset 2 limit 1;
  select id into a2 from ufl_teams where season = 2026 order by id offset 3 limit 1;
  insert into ufl_games (season, week, home_team_id, away_team_id, kickoff_at) values (2026, 3, h, aw, now() - interval '4 hours') returning id into g1;
  insert into ufl_games (season, week, home_team_id, away_team_id, kickoff_at) values (2026, 3, h2, a2, now() - interval '1 hour') returning id into g2;
  select id into qb from players where ufl_team_id = h and position = 'QB' order by id limit 1;
  select id into wr from players where ufl_team_id = aw and position = 'WR' order by id limit 1;
  select id into other from players where ufl_team_id = h2 and position = 'QB' order by id limit 1;

  perform t.login(null);
  perform t.eq(t.err('select * from autoscore_due(''wrong'')'), 'Bad key.', 'key needed');
  perform t.eq((select string_agg(game_id::text, ',') from autoscore_due(k)), g1::text, 'only the finished game is due');
  perform t.eq((select count(*)::int from autoscore_due(k)), 0, 'not again within 10 minutes');

  -- The WR was typed by hand already: his numbers win.
  insert into player_week_stats (player_id, season, week, rec, rec_yds) values (wr, 2026, 3, 9, 99);
  perform t.eq(t.err(format('select autoscore_save(%L, %s, 20, 17, %L, ''{}'')', k, g1, jsonb_build_array(jsonb_build_object('player_id', other, 'pass_yds', 1)))),
               'A player isn''t on either team.', 'wrong team refused');
  n := autoscore_save(k, g1, 20, 17, jsonb_build_array(
         jsonb_build_object('player_id', qb, 'pass_yds', 250, 'pass_td', 2),
         jsonb_build_object('player_id', wr, 'rec', 5, 'rec_yds', 50)), array['Check a name']);
  perform t.eq(n, 1, 'one new row');
  perform t.eq((select pass_yds || '/' || pass_td || '/' || rush_yds from player_week_stats where player_id = qb and week = 3), '250/2/0', 'QB saved, rest 0');
  perform t.eq((select rec_yds from player_week_stats where player_id = wr and week = 3), 99, 'hand-typed kept');
  perform t.eq((select home_score || '-' || away_score || is_final from ufl_games where id = g1), '20-17true', 'score saved');
  perform t.eq(t.err(format('select autoscore_save(%L, %s, 20, 17, ''[]'', ''{}'')', k, g1)), 'That game is already final.', 'no second save');

  -- "Ready to finalize" only once the whole week is in, and only once.
  perform t.eq((select count(*)::int from scores_ready_due(k)), 0, 'week not complete');
  update ufl_games set kickoff_at = now() - interval '5 hours' where id = g2;
  perform autoscore_save(k, g2, 10, 3, '[]', '{}');
  perform t.eq((select title || '|' || body from scores_ready_due(k)), 'Week 3 stats are in|1 thing to check, then finalize.', 'ready message');
  perform t.eq((select count(*)::int from scores_ready_due(k)), 0, 'sent once');

  -- Players can't read the log; clients can't reach the internals.
  perform t.login((select id from profiles where not is_admin limit 1));
  set local role authenticated;
  perform t.eq((select count(*)::int from autoscore_log), 0, 'log is admin only');
  perform t.eq(t.err('select autoscore_ping()'), 'permission denied for function autoscore_ping', 'ping is internal');
  reset role;
end $$;

-- ── Draft ───────────────────────────────────────────────────────────────────
do $$
declare
  c uuid := t.usr('c@sr.test'); f uuid := t.usr('f@sr.test'); x uuid := t.usr('x@sr.test'); adm uuid;
  lg uuid; tc uuid; tf uuid; cur uuid; p int; best int; qd int; i int; v_ids int[];
begin
  select id into adm from profiles where is_admin limit 1;
  perform t.login(c);
  lg := create_league('Draft', 2026, 4, 'Commish');
  perform t.login(f);
  perform join_league((select invite_code from leagues where id = lg), 'Friend');
  perform t.login(c);
  perform add_unclaimed_team(lg, 'C3'); perform add_unclaimed_team(lg, 'C4');
  select id into tc from fantasy_teams where league_id = lg and name = 'Commish';
  select id into tf from fantasy_teams where league_id = lg and name = 'Friend';

  -- Rankings: admin only; best first; unranked otherwise.
  select array_agg(id order by id desc) into v_ids from (select id from players where season = 2026 and position in ('WR', 'RB') order by id desc limit 30) z;
  perform t.eq(t.err(format('select admin_set_draft_ranks(2026, %L)', v_ids)), 'Admins only.', 'ranks admin only');
  perform t.login(adm);
  perform t.eq(admin_set_draft_ranks(2026, v_ids), 30, '30 ranked');
  best := v_ids[1];

  -- Clock settings: commissioner only, sane range.
  perform t.login(f);
  perform t.eq(t.err(format('select set_draft_clock(%L, 60)', lg)), 'Only the commissioner can change the clock, before the draft ends.', 'clock commish only');
  perform t.login(c);
  perform t.eq(t.err(format('select set_draft_clock(%L, 5)', lg)), 'The pick clock can be 30 seconds to 24 hours.', 'clock range');
  perform set_draft_clock(lg, 60);
  perform start_draft(lg);
  -- Fixed order for the test: Commish, Friend, C3, C4.
  update fantasy_teams set draft_slot = null where league_id = lg;
  update fantasy_teams set draft_slot = case name when 'Commish' then 1 when 'Friend' then 2 when 'C3' then 3 else 4 end where league_id = lg;
  update draft_picks d set fantasy_team_id = (select id from fantasy_teams t where t.league_id = lg
    and t.draft_slot = case when d.round % 2 = 1 then (d.overall_pick - 1) % 4 + 1 else 4 - (d.overall_pick - 1) % 4 end) where d.league_id = lg;

  perform t.eq((select draft_clock_from is not null and not draft_paused from leagues where id = lg), true, 'clock running');
  perform t.eq(draft_tick(lg), false, 'time left: no pick');

  -- Clock runs out: no queue → best-ranked player.
  update leagues set draft_clock_from = now() - interval '62 seconds' where id = lg;
  perform t.login(f);  -- any member's room can trigger it
  perform t.eq(draft_tick(lg), true, 'expired: picked');
  perform t.eq((select player_id from draft_picks where league_id = lg and overall_pick = 1), best, 'best ranked');
  perform t.eq((select details->>'auto' from transactions where league_id = lg and player_id = best), 'true', 'logged as auto');
  perform t.eq((select draft_clock_from = now() from leagues where id = lg), true, 'clock restarted');
  perform t.eq(draft_tick(lg), false, 'next team has its full time');

  -- A late click for pick 1 can't become pick 2.
  perform t.login(c);
  perform t.eq(t.err(format('select make_pick(%L, %s, 1)', lg, v_ids[5])), 'Pick 1 was already made. The draft has moved on to pick 2.', 'stale click refused');

  -- Friend's queue: taken players are skipped, order kept; private.
  select id into qd from players where season = 2026 and position = 'TE' order by id limit 1;
  perform t.eq(t.err(format('select set_draft_queue(%L, %L)', tf, array[qd])), 'That''s not your team.', 'queue is own team only');
  perform t.login(f);
  perform set_draft_queue(tf, array[best, qd, v_ids[2], qd]);
  perform t.login(x);
  perform t.eq(t.err(format('select draft_tick(%L)', lg)), 'You''re not in this league.', 'outsiders can''t tick');
  perform t.login(c);
  set local role authenticated;
  perform t.eq((select count(*)::int from draft_queue), 0, 'commissioner can''t see a friend''s queue');
  reset role;
  update leagues set draft_clock_from = now() - interval '62 seconds' where id = lg;

  -- Paused: nothing happens until resumed, and resuming gives full time.
  perform set_draft_paused(lg, true);
  update leagues set draft_clock_from = now() - interval '1 hour' where id = lg;
  perform t.eq(draft_tick(lg), false, 'paused');
  perform set_draft_paused(lg, false);
  perform t.eq(draft_tick(lg), false, 'resume restarts the clock');
  update leagues set draft_clock_from = now() - interval '62 seconds' where id = lg;
  perform t.eq(draft_tick(lg), true, 'queue pick');
  perform t.eq((select player_id from draft_picks where league_id = lg and overall_pick = 2), qd, 'first available in the queue');

  -- Undo pauses, so the clock can't put the same pick straight back.
  perform undo_last_pick(lg);
  perform t.eq((select draft_paused from leagues where id = lg), true, 'undo pauses');
  perform set_draft_paused(lg, false);

  -- Commissioner turns autopick on for everyone and removes the clock: the draft finishes legally.
  perform set_draft_clock(lg, null);
  for cur in select id from fantasy_teams where league_id = lg loop perform set_autopick(cur, true); end loop;
  for i in 1..60 loop
    update leagues set draft_clock_from = now() - interval '3 seconds' where id = lg;
    exit when not draft_tick(lg);
  end loop;
  perform t.eq((select draft_status from leagues where id = lg), 'done', 'autopick finishes the draft');
  perform t.eq((select string_agg(distinct z.cnt::text, ',') from (select count(*) cnt from lineups l join fantasy_teams ft on ft.id = l.fantasy_team_id
                where ft.league_id = lg and l.week = 1 group by l.fantasy_team_id) z), '8', 'every team fills all 8 slots');
  perform t.eq((select count(*)::int from matchups where league_id = lg), 16, 'schedule built');
  perform t.eq(t.err(format('select set_draft_clock(%L, 60)', lg)), 'Only the commissioner can change the clock, before the draft ends.', 'no clock after the draft');

  -- The currently deployed app calls make_pick with two named arguments: still works.
  perform t.eq(t.err(format('select make_pick(p_league => %L, p_player => %s)', lg, best)), 'The draft isn''t running.', 'two-argument call resolves');
end $$;

select 'season-ready ok' as result;
