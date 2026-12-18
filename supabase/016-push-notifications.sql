-- UFL Fantasy — 016: phone notifications (web push). Dec 18, from the Sleeper/CBS review.
--   * push_subscriptions: one row per device that turned notifications on (Account page).
--   * push_config: the VAPID public key + a SHA-256 hash of the private key. The admin makes the key
--     pair in the browser (Admin → Notifications); the private key itself only ever lives in Vercel
--     (env VAPID_PRIVATE_KEY). Server code proves it has the key by sending it; we compare hashes.
--   * push_due(key, lineups): works out what should be sent now and logs it (push_log) so nothing
--     is sent twice:  new trade offers, answered offers, waiver results, "you're on the clock",
--     and (lineups = true, once a day) lineup warnings before kickoff.
-- Run AFTER 015. Safe to re-run.

create table if not exists push_subscriptions (
  id          serial primary key,
  user_id     uuid not null references profiles (id) on delete cascade,
  endpoint    text not null unique,
  p256dh      text not null,
  auth        text not null,
  created_at  timestamptz not null default now()
);
alter table push_subscriptions enable row level security;
drop policy if exists "own read" on push_subscriptions;
create policy "own read" on push_subscriptions for select to authenticated using (user_id = auth.uid());

create table if not exists push_config (
  id                 int primary key default 1 check (id = 1),
  public_key         text not null,
  private_key_sha256 text not null,
  updated_at         timestamptz not null default now()
);
alter table push_config enable row level security;   -- no policies: functions only

create table if not exists push_log (
  user_id  uuid not null references profiles (id) on delete cascade,
  kind     text not null,
  ref      text not null,
  sent_at  timestamptz not null default now(),
  primary key (user_id, kind, ref)
);
alter table push_log enable row level security;      -- no policies: functions only

-- ---------------------------------------------------------------------------
-- Devices
create or replace function public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text)
returns void language plpgsql security definer set search_path = public as $$
declare v_uid uuid := require_login();
begin
  if coalesce(p_endpoint, '') !~ '^https://' or coalesce(p_p256dh, '') = '' or coalesce(p_auth, '') = '' then
    raise exception 'That doesn''t look like a push subscription.';
  end if;
  insert into push_subscriptions (user_id, endpoint, p256dh, auth) values (v_uid, p_endpoint, p_p256dh, p_auth)
  on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth;
end $$;

create or replace function public.delete_push_subscription(p_endpoint text)
returns void language plpgsql security definer set search_path = public as $$
declare v_uid uuid := require_login();
begin
  delete from push_subscriptions where endpoint = p_endpoint and user_id = v_uid;
end $$;

create or replace function public.push_public_key()
returns text language sql stable security definer set search_path = public as $$
  select public_key from push_config where id = 1;
$$;

-- Admin sets a new key pair. Old devices were subscribed with the old key, so they're removed.
create or replace function public.admin_set_push_keys(p_public text, p_private_sha256 text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Admins only.'; end if;
  if coalesce(p_public, '') !~ '^[A-Za-z0-9_-]{80,100}$' or coalesce(p_private_sha256, '') !~ '^[0-9a-f]{64}$' then
    raise exception 'Bad key format.';
  end if;
  insert into push_config (id, public_key, private_key_sha256, updated_at) values (1, p_public, p_private_sha256, now())
  on conflict (id) do update set public_key = excluded.public_key, private_key_sha256 = excluded.private_key_sha256, updated_at = now();
  delete from push_subscriptions;
end $$;

create or replace function public.push_key_ok(p_key text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from push_config
                 where id = 1 and private_key_sha256 = encode(extensions.digest(coalesce(p_key, ''), 'sha256'), 'hex'));
$$;

-- Server-side: one user's devices (for "Send a test").
create or replace function public.push_targets(p_key text, p_user uuid)
returns table (endpoint text, p256dh text, auth text)
language plpgsql stable security definer set search_path = public as $$
begin
  if not push_key_ok(p_key) then raise exception 'Bad push key.'; end if;
  return query select s.endpoint, s.p256dh, s.auth from push_subscriptions s where s.user_id = p_user;
end $$;

-- Server-side: the push service says this device is gone (404/410).
create or replace function public.push_gone(p_key text, p_endpoint text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not push_key_ok(p_key) then raise exception 'Bad push key.'; end if;
  delete from push_subscriptions where endpoint = p_endpoint;
end $$;

-- ---------------------------------------------------------------------------
-- What to send now. Each message is logged once per (user, kind, ref), even for users with no
-- device yet, so turning notifications on later doesn't replay old news.
create or replace function public.push_due(p_key text, p_lineups boolean default false)
returns table (user_id uuid, title text, body text, url text, endpoint text, p256dh text, auth text)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
begin
  if not push_key_ok(p_key) then raise exception 'Bad push key.'; end if;

  create temp table if not exists _due (user_id uuid, kind text, ref text, title text, body text, url text) on commit drop;
  truncate _due;

  -- 1. New trade offers → the team that received it.
  insert into _due
  select t.owner_id, 'offer_new', o.id::text, 'Trade offer',
         f.name || ' sent you an offer (' || cardinality(o.give_players) || ' for ' || cardinality(o.get_players) || ').',
         '/leagues/' || o.league_id || '/trades'
  from trade_offers o join fantasy_teams t on t.id = o.to_team_id join fantasy_teams f on f.id = o.from_team_id
  where o.status = 'pending' and o.created_at > now() - interval '3 days' and t.owner_id is not null;

  -- 2. Answered offers → the team that sent it.
  insert into _due
  select f.owner_id, 'offer_done', o.id::text,
         case o.status when 'accepted' then 'Trade accepted' when 'rejected' then 'Trade rejected'
                       when 'vetoed' then 'Trade vetoed' else 'Trade offer closed' end,
         case o.status when 'accepted' then t.name || ' accepted your trade. It''s done.'
                       when 'rejected' then t.name || ' turned down your offer.'
                       when 'vetoed' then 'The commissioner vetoed your offer to ' || t.name || '.'
                       else 'Your offer to ' || t.name || ' can''t happen anymore: ' || coalesce(o.note, o.status) || '.' end,
         '/leagues/' || o.league_id || '/trades'
  from trade_offers o join fantasy_teams t on t.id = o.to_team_id join fantasy_teams f on f.id = o.from_team_id
  where o.status in ('accepted', 'rejected', 'vetoed', 'failed') and o.responded_at > now() - interval '3 days'
    and f.owner_id is not null;

  -- 3. Waiver results (one message per team per run day).
  insert into _due
  select t.owner_id, 'waivers', c.league_id || ':' || c.week || ':' || (c.processed_at at time zone 'America/New_York')::date,
         'Waivers ran',
         l.name || ': ' || concat_ws(', ',
           nullif(count(*) filter (where c.status = 'won') || ' won', '0 won'),
           nullif(count(*) filter (where c.status = 'lost') || ' lost', '0 lost'),
           nullif(count(*) filter (where c.status = 'invalid') || ' not allowed', '0 not allowed')) || '.',
         '/leagues/' || c.league_id || '/players'
  from waiver_claims c join fantasy_teams t on t.id = c.fantasy_team_id join leagues l on l.id = c.league_id
  where c.status in ('won', 'lost', 'invalid') and c.processed_at > now() - interval '1 day' and t.owner_id is not null
  group by t.owner_id, c.league_id, c.week, (c.processed_at at time zone 'America/New_York')::date, l.name;

  -- 4. Draft: whoever is on the clock.
  insert into _due
  select t.owner_id, 'on_clock', p.league_id || ':' || p.overall_pick, 'You''re on the clock',
         l.name || ': round ' || p.round || ', pick ' || p.overall_pick || '.',
         '/leagues/' || p.league_id || '/draft'
  from leagues l
  join lateral (select * from draft_picks d where d.league_id = l.id and d.player_id is null order by d.overall_pick limit 1) p on true
  join fantasy_teams t on t.id = p.fantasy_team_id
  where l.draft_status = 'in_progress' and t.owner_id is not null;

  -- 5. Lineup warnings (daily run only): this week's lineup has an empty slot or a starter with no
  --    game, and an unlocked game for this week kicks off within 30 hours.
  if p_lineups then
    insert into _due
    select x.owner_id, 'lineup', x.league_id || ':' || x.week || ':' || (now() at time zone 'America/New_York')::date,
           'Check your lineup',
           x.league_name || ', week ' || x.week || ': ' || concat_ws(' and ',
             case when x.empty > 0 then x.empty || ' empty slot' || case when x.empty > 1 then 's' else '' end end,
             case when x.no_game > 0 then x.no_game || ' starter' || case when x.no_game > 1 then 's' else '' end || ' with no game' end) || '.',
           '/leagues/' || x.league_id || '/team/' || x.team_id
    from (
      select l.id as league_id, l.name as league_name, t.id as team_id, t.owner_id, w.week,
             8 - count(lu.player_id) as empty,
             count(lu.player_id) filter (where not exists (
               select 1 from ufl_games g where g.season = l.season and g.week = w.week
                 and (g.home_team_id = p.ufl_team_id or g.away_team_id = p.ufl_team_id))) as no_game
      from leagues l
      cross join lateral (select league_current_week(l.id) as week) w
      join fantasy_teams t on t.league_id = l.id and t.owner_id is not null
      left join lineups lu on lu.fantasy_team_id = t.id and lu.week = w.week and lu.player_id is not null
      left join players p on p.id = lu.player_id
      where l.draft_status = 'done'
        and not exists (select 1 from stat_weeks s where s.season = l.season and s.week = w.week and s.is_final)
        and exists (select 1 from ufl_games g where g.season = l.season and g.week = w.week
                    and g.kickoff_at > now() and g.kickoff_at < now() + interval '30 hours')
      group by l.id, l.name, t.id, t.owner_id, w.week
    ) x
    where x.empty > 0 or x.no_game > 0;
  end if;

  -- Keep only what hasn't been sent, log it, and return it with each of the user's devices.
  delete from _due d where exists (select 1 from push_log g where g.user_id = d.user_id and g.kind = d.kind and g.ref = d.ref);
  insert into push_log (user_id, kind, ref) select distinct d.user_id, d.kind, d.ref from _due d on conflict do nothing;
  return query
    select d.user_id, d.title, d.body, d.url, s.endpoint, s.p256dh, s.auth
    from _due d join push_subscriptions s on s.user_id = d.user_id;
end $$;

revoke execute on function public.save_push_subscription(text, text, text) from public, anon;
revoke execute on function public.delete_push_subscription(text) from public, anon;
revoke execute on function public.admin_set_push_keys(text, text) from public, anon;
revoke execute on function public.push_key_ok(text) from public, anon, authenticated;
grant execute on function public.save_push_subscription(text, text, text) to authenticated;
grant execute on function public.delete_push_subscription(text) to authenticated;
grant execute on function public.admin_set_push_keys(text, text) to authenticated;
grant execute on function public.push_public_key() to anon, authenticated;
-- Key-guarded (the caller must send the VAPID private key), so the server can call them without a session.
grant execute on function public.push_targets(text, uuid) to anon, authenticated;
grant execute on function public.push_gone(text, text) to anon, authenticated;
grant execute on function public.push_due(text, boolean) to anon, authenticated;
