-- UFL Fantasy — 012: roster limits are checked when a claim is SUBMITTED, not just
-- when waivers run. Found Dec 9: a team at the QB limit could submit "+QB / -TE";
-- it would only have been thrown out as invalid at the waiver run.
--   * roster_change_error(): a move can't push a position over its limit or the
--     roster over its size, and can't make an existing overage worse. (The 2026
--     test leagues were drafted before position limits: Test2 teams carry 6 RBs.
--     The old check blocked every add for them, even WR-for-WR.) Also used by
--     waiver processing and commissioner trades.
--   * submit_claim(): refuses illegal claims with a plain-English reason.
--   * One-time cleanup: pending claims that are already illegal become 'invalid'.
-- Run AFTER 001–011. Safe to re-run.

create or replace function public.roster_change_error(p_team uuid, p_out int[], p_in int[])
returns text language plpgsql stable security definer set search_path = public as $$
declare
  v_settings jsonb;
  v_size_max int;
  v_before int;
  v_after int;
  r record;
begin
  select l.settings into v_settings from leagues l join fantasy_teams t on t.league_id = l.id where t.id = p_team;
  v_size_max := (v_settings->>'roster_size')::int;

  select count(*) into v_before from roster_spots where fantasy_team_id = p_team;
  select count(*) into v_after from (
    select player_id from roster_spots where fantasy_team_id = p_team and not (player_id = any(p_out))
    union all select unnest(p_in)) x;
  if v_after > v_size_max and v_after > v_before then
    return format('Rosters max out at %s players. Choose someone to drop.', v_size_max);
  end if;

  for r in
    with cur as (select player_id from roster_spots where fantasy_team_id = p_team),
         aft as (select player_id from cur where not (player_id = any(p_out)) union all select unnest(p_in))
    select p.position::text as pos,
           count(*) filter (where x.side = 'before') as n_before,
           count(*) filter (where x.side = 'after') as n_after
    from (select player_id, 'before' as side from cur union all select player_id, 'after' from aft) x
    join players p on p.id = x.player_id
    group by p.position
  loop
    if (v_settings->'position_max'->>r.pos) is not null
       and r.n_after > (v_settings->'position_max'->>r.pos)::int
       and r.n_after > r.n_before then
      return format('That would give the team %s %s (max %s).', r.n_after, r.pos, v_settings->'position_max'->>r.pos);
    end if;
  end loop;
  return null;
end $$;

create or replace function public.submit_claim(p_team uuid, p_add int, p_drop int)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_league leagues%rowtype;
  v_week int;
  v_rank int;
  v_err text;
  v_pos text;
  v_max int;
  v_have int;
  v_size int;
begin
  perform require_login();
  if not can_manage_team(p_team) then raise exception 'That''s not your team.'; end if;
  select l.* into v_league from leagues l join fantasy_teams t on t.league_id = l.id where t.id = p_team;
  if v_league.draft_status <> 'done' then raise exception 'Waivers open after the draft.'; end if;
  select position::text into v_pos from players where id = p_add and season = v_league.season;
  if v_pos is null then raise exception 'That player isn''t in this league''s season.'; end if;
  if exists (select 1 from roster_spots where league_id = v_league.id and player_id = p_add) then
    raise exception 'He''s already on a roster.';
  end if;
  if p_drop is not null and not exists (select 1 from roster_spots where fantasy_team_id = p_team and player_id = p_drop) then
    raise exception 'The player you''re dropping isn''t on your roster.';
  end if;

  -- Roster size + position limits, checked now so an illegal claim never gets in.
  v_err := roster_change_error(p_team, case when p_drop is null then '{}'::int[] else array[p_drop] end, array[p_add]);
  if v_err is not null then
    v_max := (v_league.settings->'position_max'->>v_pos)::int;
    select count(*) into v_have from roster_spots rs join players p on p.id = rs.player_id
      where rs.fantasy_team_id = p_team and p.position::text = v_pos;
    v_size := (v_league.settings->>'roster_size')::int;
    if v_max is not null and v_have >= v_max then
      if v_max = 1 then
        raise exception 'You already have a % (limit 1). To add this %, drop your %.', v_pos, v_pos, v_pos;
      else
        raise exception 'You already have % % (limit %). To add this %, drop one of them.', v_have, v_pos, v_max, v_pos;
      end if;
    elsif p_drop is null then
      raise exception 'Your roster is full (% players). Choose someone to drop.', v_size;
    else
      raise exception '%', v_err;
    end if;
  end if;

  v_week := league_current_week(v_league.id);
  if exists (select 1 from waiver_claims where fantasy_team_id = p_team and week = v_week and status = 'pending'
             and add_player_id = p_add and drop_player_id is not distinct from p_drop) then
    raise exception 'You already have that claim in.';
  end if;
  select coalesce(max(team_rank), 0) + 1 into v_rank from waiver_claims where fantasy_team_id = p_team and week = v_week;
  insert into waiver_claims (league_id, fantasy_team_id, week, add_player_id, drop_player_id, team_rank)
  values (v_league.id, p_team, v_week, p_add, p_drop, v_rank);
  perform ensure_waiver_priority(v_league.id, v_week);
end $$;

-- Permissions unchanged by create-or-replace, restated for a fresh database.
revoke execute on function public.roster_change_error(uuid, int[], int[]) from public, anon, authenticated;
revoke execute on function public.submit_claim(uuid, int, int) from public, anon;
grant execute on function public.submit_claim(uuid, int, int) to authenticated;

-- One-time cleanup: claims already in that break the rules.
with bad as (
  select c.id, roster_change_error(c.fantasy_team_id,
           case when c.drop_player_id is null then '{}'::int[] else array[c.drop_player_id] end,
           array[c.add_player_id]) as err
  from waiver_claims c where c.status = 'pending'
)
update waiver_claims w
   set status = 'invalid', processed_at = now(), note = 'Breaks roster limits: ' || bad.err
  from bad
 where w.id = bad.id and bad.err is not null;

select (select count(*) from waiver_claims where status = 'invalid' and note like 'Breaks roster limits:%') as "claims marked invalid",
       'ok' as "012 applied";
