-- 024: auto-subs. Pairing rules, locks, the swap at finalize, stat fixes, reopening, roster moves.
create schema t;
create function t.eq(actual anycompatible, expected anycompatible, label text) returns void
language plpgsql as $$
begin
  if actual is distinct from expected then raise exception 'FAIL %: expected %, got %', label, expected, actual; end if;
end $$;
create function t.err(p_sql text) returns text language plpgsql as $$
begin execute p_sql; return 'no error'; exception when others then return sqlerrm; end $$;
create function t.login(u uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', u)::text, true);
$$;
create function t.usr(p_email text) returns uuid language plpgsql as $$
declare v uuid := gen_random_uuid(); begin insert into auth.users (id, email) values (v, p_email); return v; end $$;
create function t.kick(p_player int, p_week int, p_at timestamptz) returns void language sql as $$
  update ufl_games g set kickoff_at = p_at from players p
  where p.id = p_player and g.season = 2026 and g.week = p_week and p.ufl_team_id in (g.home_team_id, g.away_team_id);
$$;
create function t.score(p_player int, p_week int, p_yds int) returns void language sql as $$
  insert into player_week_stats (player_id, season, week, rush_yds) values (p_player, 2026, p_week, p_yds);
$$;
create function t.at(p_team uuid, p_week int, p_slot text) returns int language sql as $$
  select player_id from lineups where fantasy_team_id = p_team and week = p_week and slot = p_slot;
$$;
create function t.state(p_league uuid, p_week int, p_starter int) returns text language sql as $$
  select state from league_auto_subs(p_league, p_week) where starter_id = p_starter;
$$;

do $$
declare
  adm uuid := t.usr('adm@s.test'); a uuid := t.usr('a@s.test'); x uuid := t.usr('x@s.test');
  lg uuid; ta uuid; tb uuid; g int[]; r int[]; w int[]; qb int; fa int; lu jsonb;
  mk text := 'select set_auto_sub(%L, %s, %s, %s)';
begin
  update profiles set is_admin = true where id = adm;
  delete from player_week_stats where season = 2026; delete from ufl_games where season = 2026; delete from stat_weeks where season = 2026;
  insert into ufl_games (season, week, home_team_id, away_team_id, kickoff_at)
  select 2026, wk, min(id) filter (where rn = 2 * n - 1), min(id) filter (where rn = 2 * n), now() + wk * interval '7 days' + n * interval '3 hours'
  from (select id, row_number() over (order by id) rn from ufl_teams where season = 2026) z, generate_series(1, 4) n, generate_series(1, 4) wk
  group by wk, n;
  -- One RB and one WR from each of the four games, earliest first.
  select array_agg(pid order by k) into r from (select distinct on (u.id) u.kickoff_at k, p.id pid from ufl_games u join players p on p.ufl_team_id in (u.home_team_id, u.away_team_id)
    where u.season = 2026 and u.week = 1 and p.position = 'RB' and p.status is distinct from 'released' order by u.id, p.id) z;
  select array_agg(pid order by k) into w from (select distinct on (u.id) u.kickoff_at k, p.id pid from ufl_games u join players p on p.ufl_team_id in (u.home_team_id, u.away_team_id)
    where u.season = 2026 and u.week = 1 and p.position = 'WR' and p.status is distinct from 'released' order by u.id, p.id) z;
  perform t.eq(cardinality(r) + cardinality(w), 8, 'test players found');
  select id into qb from players where season = 2026 and position = 'QB' order by id limit 1;
  select id into fa from players where season = 2026 and position = 'TE' and status is distinct from 'released' order by id limit 1;

  perform t.login(a);
  lg := create_league('Subs', 2026, 4, 'Team A');
  perform add_unclaimed_team(lg, 'Team B'); perform add_unclaimed_team(lg, 'Team C'); perform add_unclaimed_team(lg, 'Team D');
  select id into ta from fantasy_teams where league_id = lg and name = 'Team A';
  select id into tb from fantasy_teams where league_id = lg and name = 'Team B';
  perform generate_schedule(lg);
  update leagues set draft_status = 'done' where id = lg;
  insert into roster_spots (league_id, fantasy_team_id, player_id, acquired_via)
  select lg, ta, p, 'draft' from unnest(array[r[2], r[3], r[4], w[1], w[2], w[3], w[4], qb]) p;
  insert into roster_spots (league_id, fantasy_team_id, player_id, acquired_via) values (lg, tb, r[1], 'draft');
  lu := jsonb_build_object('RB', r[2], 'WR1', w[1], 'WR2', w[2], 'FLEX', w[3], 'QB', qb);
  perform set_lineup(ta, 1, lu);   -- bench: r3, r4, w4

  -- ── Who can be paired ──
  perform t.eq(t.err(format(mk, ta, 1, r[2], w[4])), 'A WR can''t play the RB slot.', 'position');
  perform t.eq(t.err(format(mk, ta, 1, r[2], r[1])), 'Both players have to be on your roster.', 'not my player');
  perform t.eq(t.err(format(mk, ta, 1, w[1], w[2])), 'An auto-sub has to come from your bench.', 'already starting');
  perform t.eq(t.err(format(mk, ta, 1, r[3], r[4])), 'He isn''t in your saved lineup for week 1.', 'not a starter');
  perform t.login(x);
  perform t.eq(t.err(format(mk, ta, 1, r[2], r[3])), 'That''s not your team.', 'not your team');
  perform t.eq(t.err(format('select * from league_auto_subs(%L, 1)', lg)), 'You''re not in this league.', 'members only');
  perform t.login(a);
  perform set_auto_sub(ta, 1, r[2], r[3]);
  perform t.eq(t.state(lg, 1, r[2]), 'set', 'paired');
  perform t.eq(t.err(format(mk, ta, 1, w[3], r[3])), 'He''s already the auto-sub for another starter.', 'one starter each');
  perform set_auto_sub(ta, 1, r[2], r[4]);
  perform t.eq((select sub_id from auto_subs where fantasy_team_id = ta), r[4], 'replaced');
  perform set_auto_sub(ta, 1, w[3], r[3]);   -- FLEX takes an RB
  perform set_auto_sub(ta, 1, w[3], null);
  perform t.eq((select count(*)::int from auto_subs), 1, 'removed');

  -- ── League rules ──
  perform set_auto_sub_rules(lg, 1, false);
  perform t.eq(t.err(format(mk, ta, 1, w[3], r[3])), 'You''ve used all 1 auto-subs for week 1.', 'weekly limit');
  perform set_auto_sub(ta, 1, r[2], r[3]);   -- changing an existing one is fine at the limit
  perform set_auto_sub_rules(lg, 3, true);
  perform set_auto_sub(ta, 1, r[2], r[3]);   -- later kickoff: fine
  perform t.eq(t.err(format(mk, ta, 1, w[3], w[4])), 'no error', 'same or later');
  perform set_auto_sub(ta, 1, w[3], null);
  perform set_lineup(ta, 1, lu || jsonb_build_object('FLEX', r[4]));   -- w3 to the bench; FLEX now plays last
  perform t.eq(t.err(format(mk, ta, 1, r[4], w[3])), 'In this league an auto-sub can''t play before the starter.', 'earlier sub refused');
  perform set_auto_sub_rules(lg, 0, false);
  perform t.eq((select count(*)::int from auto_subs), 0, 'off removes open pairs');
  perform t.eq(t.err(format(mk, ta, 1, r[2], r[3])), 'Auto-subs are turned off in this league.', 'off');
  perform set_auto_sub_rules(lg, 3, false);
  perform t.login(x);
  perform t.eq(t.err(format('select set_auto_sub_rules(%L, 5, false)', lg)), 'Only the commissioner can change auto-subs.', 'commissioner only');
  perform t.login(a);
  perform set_lineup(ta, 1, lu);

  -- ── Lineup and roster changes before kickoff ──
  perform set_auto_sub(ta, 1, r[2], r[3]);
  perform set_lineup(ta, 1, lu || jsonb_build_object('RB', r[3]));
  perform t.eq((select count(*)::int from auto_subs), 0, 'starting the sub removes the pair');
  perform set_lineup(ta, 1, lu);
  perform set_auto_sub(ta, 1, r[2], r[3]);
  perform drop_player(ta, r[3]);
  perform t.eq((select count(*)::int from auto_subs), 0, 'dropping the sub removes the pair');
  delete from transactions where league_id = lg;
  insert into roster_spots (league_id, fantasy_team_id, player_id, acquired_via) values (lg, ta, r[3], 'draft');

  -- A waiver claim that would drop an auto-sub fails.
  perform set_auto_sub(ta, 1, r[2], r[3]);
  insert into waiver_claims (league_id, fantasy_team_id, week, add_player_id, drop_player_id, team_rank) values (lg, ta, 1, fa, r[3], 1);
  perform run_waivers(lg, true);
  perform t.eq((select status || ': ' || note from waiver_claims where league_id = lg), 'invalid: The player to drop was set as an auto-sub', 'claim fails');
  perform t.eq((select count(*)::int from auto_subs), 1, 'pair kept');

  -- ── Locks: the starter's game starts, the sub's hasn't ──
  perform set_auto_sub(ta, 1, w[1], w[4]);
  perform t.kick(r[2], 1, now() - interval '4 hours');
  perform t.eq(t.state(lg, 1, r[2]), 'locked', 'locked at the first kickoff');
  perform t.eq(t.err(format(mk, ta, 1, r[2], 'null')), 'That auto-sub is locked: one of the two games has started.', 'can''t remove');
  perform t.eq(t.err(format('select drop_player(%L, %s)', ta, r[3])) like '% is in an auto-sub that has already locked.%', true, 'can''t drop the sub');
  perform t.eq(t.err(format('select set_lineup(%L, 1, %L)', ta, lu || jsonb_build_object('FLEX', r[3]))) like 'An auto-sub is locked:%', true, 'can''t start the sub');
  insert into waiver_claims (league_id, fantasy_team_id, week, add_player_id, drop_player_id, team_rank) values (lg, ta, 1, fa, r[3], 2);
  perform run_waivers(lg, true);
  perform t.eq((select status::text from waiver_claims where league_id = lg and team_rank = 2), 'pending', 'claim waits for the week');
  delete from waiver_claims where league_id = lg;

  -- ── Results. r2 has no stats, r3 ran for 80. w1 played (even badly), so w4 stays out. ──
  update ufl_games set kickoff_at = now() - interval '5 hours', is_final = true where season = 2026 and week = 1;
  perform t.eq(t.state(lg, 1, r[2]), 'both_out', 'nobody has stats yet');
  perform t.score(r[3], 1, 80); perform t.score(w[1], 1, 0); perform t.score(w[4], 1, 100);
  perform t.eq(t.state(lg, 1, r[2]), 'going_in', 'before finalize');
  perform t.eq(t.at(ta, 1, 'RB'), r[2], 'lineup unchanged until finalize');
  perform t.login(adm); perform finalize_week(2026, 1); perform t.login(a);
  perform t.eq(t.at(ta, 1, 'RB'), r[3], 'sub is in');
  perform t.eq(t.at(ta, 2, 'RB'), r[2], 'next week is untouched');
  perform t.eq(t.at(ta, 1, 'WR1'), w[1], 'a starter who played stays in');
  perform t.eq(t.state(lg, 1, r[2]) || ' ' || t.state(lg, 1, w[1]), 'in not_needed', 'states');
  perform t.eq((select case when home_team_id = ta then home_points else away_points end from matchups where league_id = lg and week = 1 and ta in (home_team_id, away_team_id)), 8.0, 'sub''s points count');

  -- Finalizing twice changes nothing; a stat fix for the starter puts him back; reopening does too.
  perform t.login(adm); perform finalize_week(2026, 1);
  perform t.eq(t.at(ta, 1, 'RB'), r[3], 'same after finalizing again');
  perform t.score(r[2], 1, 30); perform finalize_week(2026, 1);
  perform t.eq(t.at(ta, 1, 'RB'), r[2], 'starter back after the stat fix');
  delete from player_week_stats where player_id = r[2]; perform finalize_week(2026, 1);
  perform t.eq(t.at(ta, 1, 'RB'), r[3], 'and out again');
  perform unfinalize_week(2026, 1);
  perform t.eq(t.at(ta, 1, 'RB'), r[2], 'reopened: original lineup');
  perform finalize_week(2026, 1);
  perform t.login(a);
  perform t.eq(t.err(format(mk, ta, 1, w[2], r[4])), 'Week 1 is final, so its lineup can''t change.', 'final week');

  -- History survives a later drop; neither-played leaves the starter in.
  perform drop_player(ta, r[3]);
  perform t.eq((select count(*)::int from auto_subs where week = 1), 2, 'past pairs kept');
  perform set_auto_sub(ta, 2, r[2], r[4]);
  update ufl_games set kickoff_at = now() - interval '5 hours', is_final = true where season = 2026 and week = 2;
  perform t.login(adm); perform finalize_week(2026, 2); perform t.login(a);
  perform t.eq(t.at(ta, 2, 'RB'), r[2], 'neither played: no change');

  -- Trades take open pairs along; locked pairs block them.
  perform set_auto_sub(ta, 3, r[2], r[4]);
  perform commish_trade(lg, ta, array[r[4]], tb, array[r[1]]);
  perform t.eq((select count(*)::int from auto_subs where week = 3), 0, 'traded sub');
  perform set_auto_sub(ta, 3, r[2], r[1]);
  perform t.kick(r[2], 3, now() - interval '1 hour');
  perform t.eq(t.err(format('select commish_trade(%L, %L, array[%s], %L, array[%s])', lg, ta, r[1], tb, r[4])) like '%auto-sub that has already locked%', true, 'locked trade');
  -- A locked pair doesn't stop the league from being deleted.
  delete from leagues where id = lg;
  perform t.eq((select count(*)::int from auto_subs), 0, 'league delete');
end $$;

drop schema t cascade;
select 'auto-subs: passed' as result;
