-- 016: push subscriptions, key check, and push_due (dedupe + each kind of message).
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

do $$
declare
  v_admin uuid := gen_random_uuid(); v_a uuid := gen_random_uuid(); v_b uuid := gen_random_uuid();
  v_league uuid := gen_random_uuid(); ta uuid; tb uuid; rb1 int; rb2 int; wr1 int; v_offer int;
  k text := 'test-private-key';
  pub text := repeat('A', 87);
  n int; v_titles text;
begin
  insert into auth.users (id, email) values (v_admin, 'admin@push.test'), (v_a, 'a@push.test'), (v_b, 'b@push.test');
  update profiles set is_admin = true where id = v_admin;

  -- Key setup: admin only; format checked.
  perform set_config('request.jwt.claims', json_build_object('sub', v_a)::text, true);
  perform t.eq(t.err(format('select admin_set_push_keys(%L, %L)', pub, encode(extensions.digest(k, 'sha256'), 'hex'))), 'Admins only.', 'admin only');
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin)::text, true);
  perform t.eq(t.err(format('select admin_set_push_keys(%L, %L)', 'short', 'abc')), 'Bad key format.', 'format');
  perform admin_set_push_keys(pub, encode(extensions.digest(k, 'sha256'), 'hex'));
  perform t.eq(push_public_key(), pub, 'public key readable');
  perform t.eq(t.err('select * from push_due(''wrong'')'), 'Bad push key.', 'wrong key refused');

  -- Devices: B has one; A has none.
  perform set_config('request.jwt.claims', json_build_object('sub', v_b)::text, true);
  perform t.eq(t.err('select save_push_subscription(''http://x'', ''p'', ''a'')'), 'That doesn''t look like a push subscription.', 'https only');
  perform save_push_subscription('https://push.example/b1', 'pkey', 'akey');
  perform t.eq((select count(*) from push_targets(k, v_b))::int, 1, 'B has a device');

  -- League with a pending offer A → B.
  insert into leagues (id, name, season, commissioner_id, invite_code, max_teams, settings, scoring)
  values (v_league, 'Push Test', 2081, v_admin, 'PUSH81', 4, default_settings(), default_scoring());
  insert into fantasy_teams (league_id, owner_id, name, draft_slot) values (v_league, v_a, 'Alpha', 1) returning id into ta;
  insert into fantasy_teams (league_id, owner_id, name, draft_slot) values (v_league, v_b, 'Bravo', 2) returning id into tb;
  insert into fantasy_teams (league_id, owner_id, name, draft_slot) values (v_league, null, 'C', 3), (v_league, null, 'D', 4);
  select id into rb1 from players where position = 'RB' order by id limit 1;
  select id into rb2 from players where position = 'RB' order by id offset 1 limit 1;
  select id into wr1 from players where position = 'WR' order by id limit 1;
  insert into roster_spots (league_id, fantasy_team_id, player_id, acquired_via) values
    (v_league, ta, rb1, 'draft'), (v_league, tb, rb2, 'draft');
  perform generate_schedule(v_league);
  update leagues set draft_status = 'done' where id = v_league;
  perform set_config('request.jwt.claims', json_build_object('sub', v_a)::text, true);
  v_offer := propose_trade(ta, tb, array[rb1], array[rb2], null);

  -- Waiver result for B (won) processed now.
  insert into waiver_claims (league_id, fantasy_team_id, week, add_player_id, team_rank, status, processed_at)
  values (v_league, tb, 1, wr1, 1, 'won', now());

  -- First run: B gets the offer + waiver message; A (no device) gets nothing but is logged.
  select count(*), string_agg(title, ' | ' order by title) into n, v_titles from push_due(k);
  perform t.eq(n::int, 2, 'two messages for B');
  perform t.eq(v_titles, 'Trade offer | Waivers ran', 'titles');
  -- Second run: nothing new (deduped).
  perform t.eq((select count(*) from push_due(k))::int, 0, 'deduped');

  -- B accepts → A gets "Trade accepted" (logged even though A has no device), then A adds a device:
  -- old news isn't replayed.
  perform set_config('request.jwt.claims', json_build_object('sub', v_b)::text, true);
  perform respond_trade(v_offer, true);
  perform t.eq((select count(*) from push_due(k))::int, 0, 'A has no device yet');
  perform t.eq((select count(*) from push_log where user_id = v_a and kind = 'offer_done')::int, 1, 'but it was logged');
  perform set_config('request.jwt.claims', json_build_object('sub', v_a)::text, true);
  perform save_push_subscription('https://push.example/a1', 'pkey', 'akey');
  perform t.eq((select count(*) from push_due(k))::int, 0, 'no replay after subscribing');

  -- Lineup warnings: a game for week 1 kicks off in 5 hours; A's lineup is empty → warned (daily run only).
  insert into ufl_teams (season, name, abbrev) values (2081, 'Home', 'HHH'), (2081, 'Away', 'AAA');
  insert into ufl_games (season, week, home_team_id, away_team_id, kickoff_at)
  select 2081, 1, (select id from ufl_teams where season = 2081 and abbrev = 'HHH'), (select id from ufl_teams where season = 2081 and abbrev = 'AAA'), now() + interval '5 hours';
  perform t.eq((select count(*) from push_due(k, false))::int, 0, 'no lineup warning without the flag');
  select count(*), max(body) into n, v_titles from push_due(k, true);
  perform t.eq(n::int, 2, 'A and B both warned (one device each)');
  perform t.eq(v_titles like 'Push Test, week 1: 8 empty slots%', true, 'lineup body');
  perform t.eq((select count(*) from push_due(k, true))::int, 0, 'once a day');

  -- Device cleanup + new keys clear devices.
  perform push_gone(k, 'https://push.example/a1');
  perform t.eq((select count(*) from push_subscriptions where user_id = v_a)::int, 0, 'gone removed');
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin)::text, true);
  perform admin_set_push_keys(repeat('B', 87), encode(extensions.digest('new-key', 'sha256'), 'hex'));
  perform t.eq((select count(*) from push_subscriptions)::int, 0, 'new keys clear devices');
  perform t.eq(t.err(format('select * from push_targets(%L, %L)', k, v_b)), 'Bad push key.', 'old key no longer works');
end $$;

drop schema t cascade;
select 'push: passed' as result;
