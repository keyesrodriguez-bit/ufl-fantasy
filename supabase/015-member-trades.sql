-- UFL Fantasy — 015: member-to-member trades + trade block (Dec 18, from the Sleeper/CBS review).
--   * trade_offers: a team proposes; the other team accepts (the trade happens right away) or
--     rejects; the proposer can cancel; the commissioner can veto any pending offer.
--   * roster_spots.on_block: a team can put players "on the trade block" for the league to see.
--   * The trade itself now lives in execute_trade() (internal), shared by commish_trade() and
--     respond_trade(). Same checks as before: players still on the right teams, nobody locked,
--     roster limits (grandfathered), lineups cleared, stale claims cancelled, one 'trade'
--     transaction with the same details shape (team_a / gave / team_b / got / week) + offer id.
--   * Executing a trade fails every other pending offer that includes a player who moved.
-- Run AFTER 014. Safe to re-run.

alter table roster_spots add column if not exists on_block boolean not null default false;

create table if not exists trade_offers (
  id            serial primary key,
  league_id     uuid not null references leagues (id) on delete cascade,
  from_team_id  uuid not null references fantasy_teams (id) on delete cascade,
  to_team_id    uuid not null references fantasy_teams (id) on delete cascade,
  give_players  int[] not null default '{}',   -- from_team sends these
  get_players   int[] not null default '{}',   -- from_team receives these
  message       text,
  status        text not null default 'pending'
                check (status in ('pending', 'accepted', 'rejected', 'cancelled', 'vetoed', 'failed')),
  note          text,
  created_by    uuid references profiles (id),
  created_at    timestamptz not null default now(),
  responded_at  timestamptz
);
create index if not exists trade_offers_league on trade_offers (league_id, status);

alter table trade_offers enable row level security;
-- The two teams involved and the commissioner see an offer; the rest of the league sees it once
-- it's accepted (as a trade in the activity feed, which reads transactions).
drop policy if exists "parties read" on trade_offers;
create policy "parties read" on trade_offers for select to authenticated using (
  can_manage_team(from_team_id) or can_manage_team(to_team_id)
  or exists (select 1 from leagues l where l.id = league_id and l.commissioner_id = auth.uid())
);
grant select on trade_offers to authenticated;

-- ---------------------------------------------------------------------------
-- The trade itself (no permission check here: callers check).
create or replace function public.execute_trade(p_league uuid, p_team_a uuid, p_players_a int[], p_team_b uuid, p_players_b int[], p_offer int)
returns void language plpgsql security definer set search_path = public as $$
declare v_league leagues%rowtype; v_week int; v_err text; pid int;
begin
  select * into v_league from leagues where id = p_league for update;
  if v_league.draft_status <> 'done' then raise exception 'Trades open after the draft.'; end if;
  if p_team_a = p_team_b then raise exception 'Pick two different teams.'; end if;
  if not exists (select 1 from fantasy_teams where id = p_team_a and league_id = p_league)
     or not exists (select 1 from fantasy_teams where id = p_team_b and league_id = p_league) then
    raise exception 'Both teams must be in this league.';
  end if;
  p_players_a := coalesce(p_players_a, '{}'); p_players_b := coalesce(p_players_b, '{}');
  if cardinality(p_players_a) + cardinality(p_players_b) = 0 then raise exception 'Pick at least one player.'; end if;
  if exists (select 1 from unnest(p_players_a) x where not exists (
      select 1 from roster_spots where fantasy_team_id = p_team_a and player_id = x))
     or exists (select 1 from unnest(p_players_b) x where not exists (
      select 1 from roster_spots where fantasy_team_id = p_team_b and player_id = x)) then
    raise exception 'Every traded player must still be on the team giving him up.';
  end if;

  v_week := league_current_week(p_league);
  foreach pid in array p_players_a || p_players_b loop
    if player_locked(pid, v_league.season, v_week) then
      raise exception 'A player in this trade is locked (his game this week has started). Try after the week is final.';
    end if;
  end loop;

  v_err := roster_change_error(p_team_a, p_players_a, p_players_b);
  if v_err is not null then raise exception '%: %', (select name from fantasy_teams where id = p_team_a), v_err; end if;
  v_err := roster_change_error(p_team_b, p_players_b, p_players_a);
  if v_err is not null then raise exception '%: %', (select name from fantasy_teams where id = p_team_b), v_err; end if;

  foreach pid in array p_players_a loop
    perform clear_from_lineups(p_team_a, pid, v_league.season, v_week);
    update roster_spots set fantasy_team_id = p_team_b, acquired_via = 'trade', acquired_at = now(), on_block = false
      where fantasy_team_id = p_team_a and player_id = pid;
  end loop;
  foreach pid in array p_players_b loop
    perform clear_from_lineups(p_team_b, pid, v_league.season, v_week);
    update roster_spots set fantasy_team_id = p_team_a, acquired_via = 'trade', acquired_at = now(), on_block = false
      where fantasy_team_id = p_team_b and player_id = pid;
  end loop;
  -- Pending claims that would drop a traded player can't work anymore.
  update waiver_claims set status = 'cancelled', note = 'Drop player was traded'
    where status = 'pending' and drop_player_id = any(p_players_a || p_players_b);
  -- Other open offers that include a player who just moved can't happen as written.
  update trade_offers set status = 'failed', responded_at = now(), note = 'A player in this offer was traded'
    where league_id = p_league and status = 'pending' and id is distinct from p_offer
      and (give_players && (p_players_a || p_players_b) or get_players && (p_players_a || p_players_b));

  insert into transactions (league_id, type, fantasy_team_id, details, created_by)
  values (p_league, 'trade', p_team_a,
          jsonb_build_object('team_a', p_team_a, 'gave', p_players_a, 'team_b', p_team_b, 'got', p_players_b, 'week', v_week)
            || case when p_offer is null then '{}'::jsonb else jsonb_build_object('offer', p_offer) end,
          auth.uid());
end $$;

-- Commissioner trade tool: same signature as 006, now a thin wrapper.
create or replace function public.commish_trade(p_league uuid, p_team_a uuid, p_players_a int[], p_team_b uuid, p_players_b int[])
returns void language plpgsql security definer set search_path = public as $$
begin
  perform require_login();
  if not exists (select 1 from leagues where id = p_league and commissioner_id = auth.uid()) then
    raise exception 'Only the commissioner can enter trades.';
  end if;
  perform execute_trade(p_league, p_team_a, p_players_a, p_team_b, p_players_b, null);
end $$;

-- ---------------------------------------------------------------------------
-- Offers
create or replace function public.propose_trade(p_from uuid, p_to uuid, p_give int[], p_get int[], p_message text)
returns int language plpgsql security definer set search_path = public as $$
declare v_league leagues%rowtype; v_id int; v_err text;
begin
  perform require_login();
  if not can_manage_team(p_from) then raise exception 'That''s not your team.'; end if;
  select l.* into v_league from leagues l join fantasy_teams t on t.league_id = l.id where t.id = p_from;
  if v_league.draft_status <> 'done' then raise exception 'Trades open after the draft.'; end if;
  if not exists (select 1 from fantasy_teams where id = p_to and league_id = v_league.id) then raise exception 'Pick a team in this league.'; end if;
  if p_from = p_to then raise exception 'You can''t trade with yourself.'; end if;
  p_give := coalesce(p_give, '{}'); p_get := coalesce(p_get, '{}');
  if cardinality(p_give) + cardinality(p_get) = 0 then raise exception 'Pick at least one player.'; end if;
  if cardinality(p_give) > 6 or cardinality(p_get) > 6 then raise exception 'Up to 6 players a side.'; end if;
  if exists (select 1 from unnest(p_give) x where not exists (select 1 from roster_spots where fantasy_team_id = p_from and player_id = x)) then
    raise exception 'You can only offer players on your roster.';
  end if;
  if exists (select 1 from unnest(p_get) x where not exists (select 1 from roster_spots where fantasy_team_id = p_to and player_id = x)) then
    raise exception 'You can only ask for players on their roster.';
  end if;
  -- Catch roster-limit problems now, with a plain reason (checked again when they accept).
  v_err := roster_change_error(p_from, p_give, p_get);
  if v_err is not null then raise exception 'Your roster: %', v_err; end if;
  v_err := roster_change_error(p_to, p_get, p_give);
  if v_err is not null then raise exception 'Their roster: %', v_err; end if;
  if exists (select 1 from trade_offers where from_team_id = p_from and to_team_id = p_to and status = 'pending'
             and give_players @> p_give and give_players <@ p_give and get_players @> p_get and get_players <@ p_get) then
    raise exception 'You already sent them that offer.';
  end if;

  insert into trade_offers (league_id, from_team_id, to_team_id, give_players, get_players, message, created_by)
  values (v_league.id, p_from, p_to, p_give, p_get, nullif(left(btrim(coalesce(p_message, '')), 280), ''), auth.uid())
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.respond_trade(p_offer int, p_accept boolean)
returns void language plpgsql security definer set search_path = public as $$
declare o trade_offers%rowtype;
begin
  perform require_login();
  select * into o from trade_offers where id = p_offer for update;
  if not found or not can_manage_team(o.to_team_id) then raise exception 'Offer not found.'; end if;
  if o.status <> 'pending' then raise exception 'That offer is no longer open (%).', o.status; end if;
  if p_accept then
    perform execute_trade(o.league_id, o.from_team_id, o.give_players, o.to_team_id, o.get_players, o.id);
    update trade_offers set status = 'accepted', responded_at = now(), note = 'Accepted' where id = o.id;
  else
    update trade_offers set status = 'rejected', responded_at = now(), note = 'Rejected' where id = o.id;
  end if;
end $$;

create or replace function public.cancel_trade(p_offer int)
returns void language plpgsql security definer set search_path = public as $$
declare o trade_offers%rowtype;
begin
  perform require_login();
  select * into o from trade_offers where id = p_offer for update;
  if not found or not can_manage_team(o.from_team_id) then raise exception 'Offer not found.'; end if;
  if o.status <> 'pending' then raise exception 'That offer is no longer open (%).', o.status; end if;
  update trade_offers set status = 'cancelled', responded_at = now(), note = 'Withdrawn' where id = o.id;
end $$;

create or replace function public.veto_trade(p_offer int)
returns void language plpgsql security definer set search_path = public as $$
declare o trade_offers%rowtype;
begin
  perform require_login();
  select * into o from trade_offers where id = p_offer for update;
  if not found or not exists (select 1 from leagues where id = o.league_id and commissioner_id = auth.uid()) then
    raise exception 'Only the commissioner can veto.';
  end if;
  if o.status <> 'pending' then raise exception 'That offer is no longer open (%).', o.status; end if;
  update trade_offers set status = 'vetoed', responded_at = now(), note = 'Vetoed by the commissioner' where id = o.id;
end $$;

-- Trade block: flag one of your players as available.
create or replace function public.set_trade_block(p_team uuid, p_player int, p_on boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform require_login();
  if not can_manage_team(p_team) then raise exception 'That''s not your team.'; end if;
  update roster_spots set on_block = coalesce(p_on, false) where fantasy_team_id = p_team and player_id = p_player;
  if not found then raise exception 'That player isn''t on your roster.'; end if;
end $$;

revoke execute on function public.execute_trade(uuid, uuid, int[], uuid, int[], int) from public, anon, authenticated;
revoke execute on function public.propose_trade(uuid, uuid, int[], int[], text) from public, anon;
revoke execute on function public.respond_trade(int, boolean) from public, anon;
revoke execute on function public.cancel_trade(int) from public, anon;
revoke execute on function public.veto_trade(int) from public, anon;
revoke execute on function public.set_trade_block(uuid, int, boolean) from public, anon;
grant execute on function public.propose_trade(uuid, uuid, int[], int[], text) to authenticated;
grant execute on function public.respond_trade(int, boolean) to authenticated;
grant execute on function public.cancel_trade(int) to authenticated;
grant execute on function public.veto_trade(int) to authenticated;
grant execute on function public.set_trade_block(uuid, int, boolean) to authenticated;
