-- UFL Fantasy — 008: waiver pickups inherit the dropped player's lineup slot.
-- Found in the Dec 7 dry run: dropping a starter on waivers left his slot empty
-- (e.g. drop your QB for a new QB -> QB slot empty, scores 0 unless you notice).
-- Now the added player moves into that slot in every unlocked week from the
-- waiver week on, when his position fits the slot. Otherwise the slot is
-- cleared as before. Run AFTER 006 + 007. Safe to re-run.

create or replace function public.inherit_lineup_slots(p_team uuid, p_drop int, p_add int, p_season int, p_from_week int)
returns void language sql security definer set search_path = public as $$
  update lineups l
  set player_id = p_add
  where l.fantasy_team_id = p_team
    and l.player_id = p_drop
    and l.week >= p_from_week
    and not player_locked(p_drop, p_season, l.week)
    and not player_locked(p_add, p_season, l.week)
    and slot_accepts(l.slot, (select position from players where id = p_add))
    and not exists (select 1 from lineups x where x.fantasy_team_id = p_team and x.week = l.week and x.player_id = p_add);
$$;

create or replace function public.run_waivers(p_league uuid)
returns int language plpgsql security definer set search_path = public as $$
declare
  v_league leagues%rowtype;
  v_week int;
  v_awarded int := 0;
  v_progress boolean;
  pr record;
  c record;
  v_err text;
begin
  select * into v_league from leagues where id = p_league for update;
  if not found or v_league.draft_status <> 'done' then return 0; end if;

  v_week := league_current_week(p_league);
  perform ensure_waiver_priority(p_league, v_week);

  loop
    v_progress := false;
    for pr in select fantasy_team_id from waiver_priority
              where league_id = p_league and week = v_week order by priority loop
      for c in select * from waiver_claims
               where fantasy_team_id = pr.fantasy_team_id and week = v_week and status = 'pending'
               order by team_rank loop
        -- Player already taken → lost
        if exists (select 1 from roster_spots where league_id = p_league and player_id = c.add_player_id) then
          update waiver_claims set status = 'lost', processed_at = now(), note = 'Another team got him first' where id = c.id;
          continue;
        end if;
        -- Drop player gone, or anyone locked → invalid
        if c.drop_player_id is not null and not exists (
             select 1 from roster_spots where fantasy_team_id = c.fantasy_team_id and player_id = c.drop_player_id) then
          update waiver_claims set status = 'invalid', processed_at = now(), note = 'The player to drop is no longer on the roster' where id = c.id;
          continue;
        end if;
        if player_locked(c.add_player_id, v_league.season, v_week)
           or (c.drop_player_id is not null and player_locked(c.drop_player_id, v_league.season, v_week)) then
          update waiver_claims set status = 'invalid', processed_at = now(), note = 'A player in this claim is locked for the week' where id = c.id;
          continue;
        end if;
        v_err := roster_change_error(c.fantasy_team_id,
                   case when c.drop_player_id is null then '{}'::int[] else array[c.drop_player_id] end,
                   array[c.add_player_id]);
        if v_err is not null then
          update waiver_claims set status = 'invalid', processed_at = now(), note = v_err where id = c.id;
          continue;
        end if;

        -- Award it
        if c.drop_player_id is not null then
          delete from roster_spots where fantasy_team_id = c.fantasy_team_id and player_id = c.drop_player_id;
          -- New player takes the dropped player's lineup slot where his position fits (Dec 7 dry-run fix).
          perform inherit_lineup_slots(c.fantasy_team_id, c.drop_player_id, c.add_player_id, v_league.season, v_week);
          perform clear_from_lineups(c.fantasy_team_id, c.drop_player_id, v_league.season, v_week);
          insert into transactions (league_id, type, fantasy_team_id, player_id, details)
          values (p_league, 'drop', c.fantasy_team_id, c.drop_player_id, jsonb_build_object('week', v_week, 'via', 'waiver'));
        end if;
        insert into roster_spots (league_id, fantasy_team_id, player_id, acquired_via)
        values (p_league, c.fantasy_team_id, c.add_player_id, 'waiver');
        insert into transactions (league_id, type, fantasy_team_id, player_id, details)
        values (p_league, 'waiver_add', c.fantasy_team_id, c.add_player_id, jsonb_build_object('week', v_week, 'claim', c.id));
        update waiver_claims set status = 'won', processed_at = now(), note = 'Claim won' where id = c.id;
        v_awarded := v_awarded + 1;
        v_progress := true;
        exit;  -- one award per team per round
      end loop;
    end loop;
    exit when not v_progress;
  end loop;
  return v_awarded;
end $$;

-- Internal helpers: not callable from the app.
revoke execute on function public.inherit_lineup_slots(uuid, int, int, int, int) from public, anon, authenticated;
revoke execute on function public.run_waivers(uuid) from public, anon, authenticated;
