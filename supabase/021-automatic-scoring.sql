-- UFL Fantasy — 021: automatic scoring. (Dec 21 review)
-- Every 30 minutes the database checks for games that kicked off 3+ hours ago and aren't final yet
-- (schedule: 021b). If there are any it calls the app's /api/autoscore, which reads the Fox Sports
-- box score and sends the stats back here. When a week's last game is in, admins get a
-- "ready to finalize" notification. Finalizing stays a human decision.
--   * Same key check as notifications (016): the caller must send the VAPID private key.
--   * Never overwrites: a player who already has stats that week (typed or pasted) is left alone,
--     and a game or week that's already final is refused.
-- Run AFTER 020. Safe to re-run.

create table if not exists autoscore_log (
  game_id      int primary key references ufl_games (id) on delete cascade,
  last_try_at  timestamptz not null default now(),
  tries        int not null default 0,
  saved_at     timestamptz,
  players      int,
  problem      text,                              -- why the last try didn't save
  notes        text[] not null default '{}'       -- what a person should check
);
alter table autoscore_log enable row level security;
drop policy if exists "admin read" on autoscore_log;
create policy "admin read" on autoscore_log for select to authenticated using (is_admin());
grant select on autoscore_log to authenticated;

-- Games that should have a box score by now. Gives up after 6 days.
create or replace function public.autoscore_candidates()
returns setof ufl_games language sql stable security definer set search_path = public as $$
  select g.* from ufl_games g
  left join autoscore_log a on a.game_id = g.id
  where not g.is_final
    and g.kickoff_at < now() - interval '3 hours'
    and g.kickoff_at > now() - interval '6 days'
    and (a.last_try_at is null or a.last_try_at < now() - interval '10 minutes')
    and not exists (select 1 from stat_weeks s where s.season = g.season and s.week = g.week and s.is_final);
$$;

-- App: which games to fetch now. Marks them as tried, so parallel calls don't double up.
create or replace function public.autoscore_due(p_key text)
returns table (game_id int, season int, week int, home_team_id int, away_team_id int)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
begin
  if not push_key_ok(p_key) then raise exception 'Bad key.'; end if;
  return query
  with due as (select * from autoscore_candidates()),
  mark as (
    insert into autoscore_log as l (game_id, last_try_at, tries)
    select d.id, now(), 1 from due d
    on conflict (game_id) do update set last_try_at = now(), tries = l.tries + 1
      where l.last_try_at < now() - interval '10 minutes'
    returning l.game_id
  )
  select d.id, d.season, d.week, d.home_team_id, d.away_team_id from due d join mark m on m.game_id = d.id;
end $$;

create or replace function public.autoscore_problem(p_key text, p_game int, p_problem text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not push_key_ok(p_key) then raise exception 'Bad key.'; end if;
  update autoscore_log set problem = left(p_problem, 300) where game_id = p_game and saved_at is null;
end $$;

-- App: save one game. p_rows = [{"player_id": 1, "pass_yds": 200, …}, …]. Returns players saved.
create or replace function public.autoscore_save(p_key text, p_game int, p_home int, p_away int, p_rows jsonb, p_notes text[])
returns int language plpgsql security definer set search_path = public as $$
declare g ufl_games%rowtype; v_zero jsonb; n int;
begin
  if not push_key_ok(p_key) then raise exception 'Bad key.'; end if;
  select * into g from ufl_games where id = p_game for update;
  if not found then raise exception 'No such game.'; end if;
  if g.is_final then raise exception 'That game is already final.'; end if;
  if exists (select 1 from stat_weeks s where s.season = g.season and s.week = g.week and s.is_final) then
    raise exception 'That week is already final.';
  end if;
  if p_home not between 0 and 150 or p_away not between 0 and 150 then raise exception 'Bad score.'; end if;
  if exists (
    select 1 from jsonb_array_elements(p_rows) r
    where not exists (select 1 from players p where p.id = (r->>'player_id')::int and p.season = g.season
                      and p.ufl_team_id in (g.home_team_id, g.away_team_id))) then
    raise exception 'A player isn''t on either team.';
  end if;

  -- Stat columns default to 0; anything the app sends fills them in.
  select jsonb_object_agg(a.attname, 0) into v_zero from pg_attribute a
  where a.attrelid = 'public.player_week_stats'::regclass and a.attnum > 0 and not a.attisdropped
    and a.attname not in ('player_id', 'season', 'week', 'points_allowed');

  insert into player_week_stats
  select x.* from jsonb_array_elements(p_rows) r,
    lateral jsonb_populate_record(null::player_week_stats,
      v_zero || r || jsonb_build_object('season', g.season, 'week', g.week)) x
  on conflict (player_id, season, week) do nothing;
  get diagnostics n = row_count;

  update ufl_games set home_score = p_home, away_score = p_away, is_final = true where id = p_game;
  insert into autoscore_log (game_id, tries, saved_at, players, notes) values (p_game, 1, now(), n, coalesce(p_notes, '{}'))
  on conflict (game_id) do update set saved_at = now(), players = excluded.players, problem = null, notes = excluded.notes;
  return n;
end $$;

-- App: weeks where every game is in but nobody has finalized → one message per admin per week.
create or replace function public.scores_ready_due(p_key text)
returns table (user_id uuid, title text, body text, url text, endpoint text, p256dh text, auth text)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
begin
  if not push_key_ok(p_key) then raise exception 'Bad key.'; end if;
  return query
  with ready as (
    select g.season, g.week, count(*) as games, coalesce(sum(cardinality(a.notes)), 0) as checks
    from ufl_games g left join autoscore_log a on a.game_id = g.id
    where g.kickoff_at > now() - interval '7 days'
      and not exists (select 1 from stat_weeks s where s.season = g.season and s.week = g.week and s.is_final)
    group by g.season, g.week
    having bool_and(g.is_final) and count(a.saved_at) > 0
       and count(*) = (select count(*) from ufl_games x where x.season = g.season and x.week = g.week)
  ),
  logged as (
    insert into push_log (user_id, kind, ref)
    select p.id, 'scores_ready', r.season || ':' || r.week from ready r cross join profiles p where p.is_admin
    on conflict do nothing
    returning push_log.user_id, push_log.ref
  )
  select l.user_id, 'Week ' || r.week || ' stats are in',
         case when r.checks > 0 then r.checks || ' thing' || case when r.checks > 1 then 's' else '' end || ' to check, then finalize.'
              else 'Everything matched. Finalize when you''re ready.' end,
         '/admin/stats?season=' || r.season || '&week=' || r.week,
         s.endpoint, s.p256dh, s.auth
  from logged l join ready r on l.ref = r.season || ':' || r.week
  join push_subscriptions s on s.user_id = l.user_id;
end $$;

-- Called by the schedule (021b): only wakes the app when a game is waiting.
create or replace function public.autoscore_ping()
returns boolean language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from autoscore_candidates()) then return false; end if;
  perform net.http_get(url := 'https://ufl-fantasy.vercel.app/api/autoscore', timeout_milliseconds := 55000);
  return true;
end $$;

revoke execute on function public.autoscore_candidates() from public, anon, authenticated;
revoke execute on function public.autoscore_ping() from public, anon, authenticated;
revoke execute on function public.autoscore_due(text) from public;
revoke execute on function public.autoscore_problem(text, int, text) from public;
revoke execute on function public.autoscore_save(text, int, int, int, jsonb, text[]) from public;
revoke execute on function public.scores_ready_due(text) from public;
grant execute on function public.autoscore_due(text) to anon, authenticated;
grant execute on function public.autoscore_problem(text, int, text) to anon, authenticated;
grant execute on function public.autoscore_save(text, int, int, int, jsonb, text[]) to anon, authenticated;
grant execute on function public.scores_ready_due(text) to anon, authenticated;

select 'ok' as "021 applied";
