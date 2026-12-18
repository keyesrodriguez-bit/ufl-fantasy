-- UFL Fantasy — 014
--   1. Lineups for a FINALIZED week can't change. Before, a player with no game that week was
--      never "locked", so a manager could edit a past week; and because a save carries forward,
--      that also overwrote the current week and every later week. Saves now refuse a final week
--      and only carry forward into weeks that aren't final.
--   2. ops_health() reports how many waiver claims the last automatic run awarded / lost / threw
--      out (all leagues combined; still no league data). pg_cron's own message is just "1 row".
-- Run AFTER 013. Safe to re-run. Same signatures, so existing grants stay.

create or replace function public.set_lineup(p_team uuid, p_week int, p_slots jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_league leagues%rowtype;
  v_slot text;
  v_new int; v_old int;
  v_pos fantasy_pos;
  v_seen int[] := '{}';
  v_weeks int;
begin
  perform require_login();
  if not can_manage_team(p_team) then raise exception 'That''s not your team.'; end if;
  select l.* into v_league from leagues l join fantasy_teams t on t.league_id = l.id where t.id = p_team;
  if v_league.draft_status <> 'done' then raise exception 'Lineups open after the draft.'; end if;
  v_weeks := (v_league.settings->>'weeks')::int;
  if p_week not between 1 and v_weeks then raise exception 'Week must be 1–%.', v_weeks; end if;
  if exists (select 1 from stat_weeks where season = v_league.season and week = p_week and is_final) then
    raise exception 'Week % is final, so its lineup can''t change.', p_week;
  end if;

  foreach v_slot in array array['QB','RB','WR1','WR2','TE','FLEX','K','DST'] loop
    v_new := nullif(p_slots->>v_slot, '')::int;
    select player_id into v_old from lineups where fantasy_team_id = p_team and week = p_week and slot = v_slot;

    if v_new is not null then
      if not exists (select 1 from roster_spots where fantasy_team_id = p_team and player_id = v_new) then
        raise exception 'A player in your lineup isn''t on your roster.';
      end if;
      select position into v_pos from players where id = v_new;
      if not slot_accepts(v_slot, v_pos) then raise exception 'A % can''t play the % slot.', v_pos, v_slot; end if;
      if v_new = any(v_seen) then raise exception 'A player can only be in one slot.'; end if;
      v_seen := v_seen || v_new;
    end if;

    if v_new is distinct from v_old then
      if v_old is not null and player_locked(v_old, v_league.season, p_week) then
        raise exception 'A player in your % slot is locked (his game has started).', v_slot;
      end if;
      if v_new is not null and player_locked(v_new, v_league.season, p_week) then
        raise exception 'You can''t start a player whose game has already started.';
      end if;
    end if;
  end loop;

  -- Carry forward to this week and every later week that isn't final.
  delete from lineups l where l.fantasy_team_id = p_team and l.week >= p_week
    and not exists (select 1 from stat_weeks sw where sw.season = v_league.season and sw.week = l.week and sw.is_final);
  insert into lineups (fantasy_team_id, week, slot, player_id)
  select p_team, w, s.key, (s.value #>> '{}')::int
  from generate_series(p_week, v_weeks) w,
       jsonb_each(p_slots) s
  where s.key in ('QB','RB','WR1','WR2','TE','FLEX','K','DST')
    and nullif(s.value #>> '{}', '') is not null
    and not exists (select 1 from stat_weeks sw where sw.season = v_league.season and sw.week = w and sw.is_final);
end $$;

create or replace function public.ops_health()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_jobid bigint; v_schedule text; v_active boolean;
  v_status text; v_started timestamptz; v_ended timestamptz; v_msg text;
  v_claims jsonb;
begin
  select j.jobid, j.schedule, j.active into v_jobid, v_schedule, v_active
  from cron.job j where j.jobname = 'ufl-waivers';

  if v_jobid is not null then
    select d.status, d.start_time, d.end_time, left(coalesce(d.return_message, ''), 200)
      into v_status, v_started, v_ended, v_msg
    from cron.job_run_details d where d.jobid = v_jobid
    order by d.start_time desc limit 1;
  end if;

  -- Claims the last automatic run processed (between its start and a minute after it ended).
  if v_started is not null then
    select jsonb_build_object(
             'won', count(*) filter (where status = 'won'),
             'lost', count(*) filter (where status = 'lost'),
             'invalid', count(*) filter (where status = 'invalid'))
      into v_claims
    from waiver_claims
    where processed_at >= v_started and processed_at <= coalesce(v_ended, v_started) + interval '1 minute';
  end if;

  return jsonb_build_object(
    'db_time', now(),
    'waiver_job', case when v_jobid is null then null
                       else jsonb_build_object('schedule', v_schedule, 'active', v_active) end,
    'last_waiver_run', case when v_status is null then null
                            else jsonb_build_object('status', v_status, 'started', v_started, 'ended', v_ended,
                                                    'message', v_msg, 'claims', v_claims) end
  );
end $$;

select 'ok' as "014 applied";
