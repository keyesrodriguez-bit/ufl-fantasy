-- 023: free agents are added right away; waivers only for players who played or were just dropped.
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
-- Everyone's game in a week.
create function t.kick(p_week int, p_at timestamptz) returns void language sql as $$
  update ufl_games set kickoff_at = p_at where season = 2026 and week = p_week;
$$;
create function t.state(p_team uuid, p_player int) returns text language sql as $$
  select coalesce((select case when locked then 'locked' when dropped then 'dropped' else 'waivers' end
                   from fantasy_teams f, waiver_wire(f.league_id, p_team, p_player) where f.id = p_team), 'free');
$$;

-- The Wednesday slot (13:00 UTC).
do $$ begin
  perform t.eq(next_waiver_run('2027-03-28 20:00+00'), '2027-03-31 13:00+00'::timestamptz, 'Sunday game → Wednesday');
  perform t.eq(next_waiver_run('2027-03-31 12:59+00'), '2027-03-31 13:00+00'::timestamptz, 'just before the run');
  perform t.eq(next_waiver_run('2027-03-31 13:00+00'), '2027-04-07 13:00+00'::timestamptz, 'at the run → next week');
  perform t.eq(next_waiver_run('2027-04-02 00:00+00'), '2027-04-07 13:00+00'::timestamptz, 'Thursday night → next Wednesday');
end $$;

do $$
declare
  adm uuid := t.usr('adm@w.test'); a uuid := t.usr('a@w.test'); b uuid := t.usr('b@w.test'); outsider uuid := t.usr('x@w.test');
  lg uuid; ta uuid; tb uuid; q int[]; w int[]; fresh int;
begin
  update profiles set is_admin = true where id = adm;
  delete from ufl_games where season = 2026; delete from stat_weeks where season = 2026;
  select array_agg(id order by id) into q from (select id from players where season = 2026 and position = 'QB' order by id limit 6) x;
  select array_agg(id order by id) into w from (select id from players where season = 2026 and position = 'WR' order by id limit 8) x;
  insert into ufl_games (season, week, home_team_id, away_team_id, kickoff_at)
  select 2026, wk, min(id) filter (where rn = 2 * g - 1), min(id) filter (where rn = 2 * g), now() + wk * interval '7 days'
  from (select id, row_number() over (order by id) rn from ufl_teams where season = 2026) x,
       generate_series(1, 4) g, generate_series(1, 3) wk group by wk, g;

  perform t.login(a);
  lg := create_league('Waivers', 2026, 4, 'Team A');
  perform t.login(b);
  perform join_league((select invite_code from leagues where id = lg), 'Team B');
  perform t.login(a);
  perform add_unclaimed_team(lg, 'Team C'); perform add_unclaimed_team(lg, 'Team D');
  select id into ta from fantasy_teams where league_id = lg and name = 'Team A';
  select id into tb from fantasy_teams where league_id = lg and name = 'Team B';
  perform t.eq(t.err(format('select add_free_agent(%L, %s, null)', ta, w[1])), 'Roster moves open after the draft.', 'before the draft');
  update leagues set draft_status = 'done' where id = lg;
  insert into roster_spots (league_id, fantasy_team_id, player_id, acquired_via) values (lg, ta, q[1], 'draft'), (lg, tb, q[2], 'draft'), (lg, tb, w[8], 'draft');
  insert into lineups (fantasy_team_id, week, slot, player_id) values (ta, 1, 'QB', q[1]);

  -- ── Before kickoff: free agents, added right away ──
  perform t.eq(t.state(ta, q[3]), 'free', 'nobody has played');
  perform t.eq(t.err(format('select submit_claim(%L, %s, %s)', ta, q[3], q[1])),
               'He''s a free agent, so no claim is needed. Go back to Players and tap Add.', 'no claims on free agents');
  perform t.eq(t.err(format('select add_free_agent(%L, %s, null)', ta, q[3])),
               'You already have a QB (limit 1). To add this QB, drop your QB.', 'limits still apply');
  perform t.eq(t.err(format('select add_free_agent(%L, %s, %s)', ta, q[3], q[2])), 'The player you''re dropping isn''t on your roster.', 'not your player');
  perform t.eq(t.err(format('select add_free_agent(%L, %s, null)', tb, w[1])), 'That''s not your team.', 'not your team');
  perform add_free_agent(ta, q[3], q[1]);
  perform t.eq((select fantasy_team_id from roster_spots where league_id = lg and player_id = q[3]), ta, 'on the team now');
  perform t.eq((select count(*)::int from roster_spots where league_id = lg and player_id = q[1]), 0, 'drop is gone');
  perform t.eq((select player_id from lineups where fantasy_team_id = ta and week = 1 and slot = 'QB'), q[3], 'takes the lineup slot');
  perform t.eq((select string_agg(type || ':' || (details->>'via'), ',' order by id) from transactions where league_id = lg and type <> 'draft'),
               'drop:free_agent,waiver_add:free_agent', 'logged');
  perform t.login(b);
  perform t.eq(t.err(format('select add_free_agent(%L, %s, %s)', tb, q[3], q[2])), 'He''s already on a roster.', 'second team is too late');

  -- ── Dropped in the last 24 hours ──
  perform t.eq(t.state(tb, q[1]), 'dropped', 'on waivers for everyone else');
  perform t.eq(t.state(ta, q[1]), 'free', 'the team that dropped him can take him back');
  perform t.eq(t.err(format('select add_free_agent(%L, %s, %s)', tb, q[1], q[2])),
               'He''s on waivers now, so you need to put in a claim. Go back to Players and tap Claim.', 'no instant add');
  perform submit_claim(tb, q[1], q[2]);
  perform t.eq(settle_waivers(), 0, 'not before the 24 hours are up');
  perform t.eq(process_all_waivers(), 0, 'not even on a Wednesday');
  update transactions set created_at = now() - interval '24 hours' where league_id = lg and type = 'drop' and player_id = q[1];
  -- He's clear, but B's claim is due: someone else can't sneak in first.
  perform t.login(a);
  perform t.eq(t.err(format('select add_free_agent(%L, %s, %s)', ta, q[1], q[3])), 'He''s already on a roster.', 'due claims go first');
  perform t.eq((select status::text from waiver_claims where fantasy_team_id = tb), 'pending', '(the failed add rolled back)');
  perform t.eq(settle_waivers(), 1, 'claim runs when he clears');
  perform t.eq((select fantasy_team_id from roster_spots where league_id = lg and player_id = q[1]), tb, 'B got him');
  perform t.eq((select details->>'via' from transactions where league_id = lg and type = 'waiver_add' and player_id = q[1]), 'waiver', 'logged as a claim');

  -- ── Two claims on one dropped player: worst team first ──
  perform t.login(b);
  perform drop_player(tb, w[8]);
  update waiver_priority set priority = priority + 10 where league_id = lg;
  update waiver_priority set priority = 1 where league_id = lg and week = 1 and fantasy_team_id = (select id from fantasy_teams where league_id = lg and name = 'Team C');
  perform t.login(a);
  perform submit_claim(ta, w[8], null);
  perform submit_claim((select id from fantasy_teams where league_id = lg and name = 'Team C'), w[8], null);
  update transactions set created_at = now() - interval '25 hours' where league_id = lg and type = 'drop';
  perform t.eq(settle_waivers(), 1, 'one winner');
  perform t.eq((select f.name from roster_spots r join fantasy_teams f on f.id = r.fantasy_team_id where r.league_id = lg and player_id = w[8]), 'Team C', 'best priority wins');
  perform t.eq((select status || ':' || note from waiver_claims where fantasy_team_id = ta and add_player_id = w[8]), 'lost:Another team got him first', 'the other loses');

  -- ── After kickoff: waivers until Wednesday ──
  perform t.kick(1, now() - interval '1 second');
  perform t.eq(t.state(ta, w[1]), 'locked', 'played this week');
  perform t.eq(t.err(format('select add_free_agent(%L, %s, null)', ta, w[1])),
               'He''s on waivers now, so you need to put in a claim. Go back to Players and tap Claim.', 'no instant add after his game');
  perform submit_claim(ta, w[1], null);
  perform t.login(adm);
  perform finalize_week(2026, 1);
  perform t.eq(t.state(ta, w[1]), 'waivers', 'final on Monday: still on waivers');
  perform t.eq((select status::text from waiver_claims where fantasy_team_id = ta and add_player_id = w[1]), 'pending', 'claim waits for Wednesday');
  perform t.eq(process_all_waivers(), 0, 'nothing before Wednesday');
  perform t.kick(1, now() - interval '8 days');  -- Wednesday has come
  perform t.eq(process_all_waivers(), 1, 'Wednesday run');
  perform t.eq(t.state(ta, w[2]), 'free', 'everyone else is a free agent after the run');
  perform t.login(a);
  perform add_free_agent(ta, w[2], null);

  -- ── A free agent add cancels the team's own claims it makes pointless ──
  perform t.login(b);
  perform drop_player(tb, q[1]);
  perform t.login(a);
  perform submit_claim(ta, q[1], q[3]);
  perform add_free_agent(ta, q[4], q[3]);
  perform t.eq((select status || ':' || note from waiver_claims where fantasy_team_id = ta and add_player_id = q[1]),
               'cancelled:Drop player was released', 'stale claim cancelled');

  -- ── Week not final by Wednesday: claims run when it's finalized ──
  perform t.kick(2, now() - interval '8 days');
  perform t.eq(t.state(ta, w[3]), 'locked', 'week 2 not final');
  perform submit_claim(ta, w[3], w[1]);
  perform t.eq(process_all_waivers(), 0, 'Wednesday passes, week not final');
  perform t.eq((select status::text from waiver_claims where fantasy_team_id = ta and add_player_id = w[3]), 'pending', 'claim kept');
  perform t.login(adm);
  perform finalize_week(2026, 2);
  perform t.eq((select status::text from waiver_claims where fantasy_team_id = ta and add_player_id = w[3]), 'won', 'runs as soon as the week is final');

  -- ── Commissioner's button skips the wait, but not a started game ──
  perform t.kick(2, now() - interval '1 second');
  perform t.login(a);
  perform submit_claim(ta, w[4], null);
  perform t.eq(process_waivers(lg), 1, 'early run');
  perform t.kick(3, now() - interval '1 second');
  perform submit_claim(ta, w[5], null);
  perform t.eq(process_waivers(lg), 0, 'locked players still wait');

  -- ── Mid-week: one game played, one not. Can't drop someone who already played ──
  perform t.kick(2, now() - interval '8 days');
  select p.id into fresh from players p join ufl_games g on g.season = 2026 and g.week = 3 and p.ufl_team_id in (g.home_team_id, g.away_team_id)
    where p.season = 2026 and p.position = 'WR' and (select ufl_team_id from players where id = w[4]) not in (g.home_team_id, g.away_team_id)
      and not exists (select 1 from roster_spots where league_id = lg and player_id = p.id) order by p.id limit 1;
  update ufl_games set kickoff_at = now() + interval '1 day' where season = 2026 and week = 3
    and (select ufl_team_id from players where id = fresh) in (home_team_id, away_team_id);
  if t.state(ta, fresh) <> 'free' then raise exception 'FAIL: his game hasn''t started, so he''s free'; end if;
  perform t.eq(t.state(ta, w[4]), 'locked', 'the one going out has played');
  perform t.eq(t.err(format('select add_free_agent(%L, %s, %s)', ta, fresh, w[4])),
                 'The player you''re dropping has already played this week. Pick someone who hasn''t.', 'locked drop refused');

  -- ── Season over ──
  insert into stat_weeks (season, week, is_final) values (2026, 10, true);
  perform t.eq(t.err(format('select add_free_agent(%L, %s, null)', ta, fresh)), 'The season is over, so rosters are closed.', 'season over');

  -- ── Who can call what ──
  perform t.login(outsider);
  perform t.eq(t.err(format('select * from league_waiver_wire(%L, null)', lg)), 'You''re not in this league.', 'members only');
  perform t.eq(has_function_privilege('authenticated', 'run_waivers(uuid, boolean)', 'execute'), false, 'run_waivers is internal');
  perform t.eq(has_function_privilege('authenticated', 'execute_add(uuid, uuid, int, int, int, int, text, int)', 'execute'), false, 'execute_add is internal');
  perform t.eq(has_function_privilege('anon', 'add_free_agent(uuid, int, int)', 'execute'), false, 'login needed');
end $$;
select 'waivers ok' as result;
