-- Seed for scripts/restore-test.mjs: a small league with a few weeks played, a waiver
-- claim and a transaction, so the backup touches every kind of table.
do $$
declare v_admin uuid := '00000000-0000-0000-0000-00000000a001';
        v_league uuid := gen_random_uuid(); v_team uuid; v_user uuid; v_player int; i int; w int;
begin
  insert into auth.users (id, email) values (v_admin, 'admin@restore.test');
  update profiles set is_admin = true where id = v_admin;
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin)::text, false);

  insert into leagues (id, name, season, commissioner_id, invite_code, max_teams, settings, scoring)
  values (v_league, 'Restore League', 2096, v_admin, 'RESTORE1', 4, default_settings(), default_scoring());
  for i in 1..4 loop
    if i = 4 then v_user := null;  -- an unclaimed team
    else
      v_user := gen_random_uuid();
      insert into auth.users (id, email) values (v_user, format('friend%s@restore.test', i));
    end if;
    insert into fantasy_teams (league_id, owner_id, name, draft_slot)
    values (v_league, v_user, 'Team ' || i, i) returning id into v_team;
    select id into v_player from players where position = 'QB' order by id offset i - 1 limit 1;
    insert into roster_spots (league_id, fantasy_team_id, player_id, acquired_via) values (v_league, v_team, v_player, 'draft');
    insert into draft_picks (league_id, overall_pick, round, fantasy_team_id, player_id, made_at)
    values (v_league, i, 1, v_team, v_player, now());
    for w in 1..10 loop
      insert into lineups (fantasy_team_id, week, slot, player_id) values (v_team, w, 'QB', v_player);
    end loop;
    for w in 1..3 loop
      insert into player_week_stats (player_id, season, week, pass_yds, pass_td, sacks)
      values (v_player, 2096, w, 100 * i + w, i % 3, 1.5);
    end loop;
  end loop;
  perform generate_schedule(v_league);
  update leagues set draft_status = 'done' where id = v_league;
  perform finalize_week(2096, 1);
  perform finalize_week(2096, 2);

  select id into v_team from fantasy_teams where league_id = v_league and name = 'Team 1';
  select id into v_player from players p where position = 'RB'
    and not exists (select 1 from roster_spots r where r.player_id = p.id) order by id limit 1;
  insert into waiver_claims (league_id, fantasy_team_id, week, add_player_id, team_rank)
  values (v_league, v_team, 3, v_player, 1);
  insert into transactions (league_id, type, fantasy_team_id, player_id, details, created_by)
  values (v_league, 'drop', v_team, v_player, '{"note": "it''s a test — quotes & dashes"}', v_admin);
end $$;
