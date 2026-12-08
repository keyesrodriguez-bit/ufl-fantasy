-- Hand-calculated scoring lines for player_points() under default_scoring().
-- Each case: insert a stat row, compare to the expected points; any mismatch aborts.
create temp table cases (label text, expected numeric, s player_week_stats);
-- A row with the table's real defaults (every stat 0) to lay each case over.
insert into player_week_stats (player_id, season, week) values (0, 0, 0);

insert into cases
select label, expected, jsonb_populate_record((select z from player_week_stats z where player_id = 0), stats)
from (values
  -- QB: 250 pass yds (10) + 2 TD (8) - 1 INT (-2) + 30 rush yds (3)
  ('QB line', 19.00, '{"player_id":1,"season":2027,"week":1,"pass_yds":250,"pass_td":2,"pass_int":1,"rush_yds":30}'::jsonb),
  -- fractional yards: 237 * 0.04 = 9.48
  ('QB decimals', 9.48, '{"player_id":2,"season":2027,"week":1,"pass_yds":237}'),
  -- WR half-PPR: 8 rec (4) + 180 yds (18) + 2 TD (12)
  ('WR line', 34.00, '{"player_id":3,"season":2027,"week":1,"rec":8,"rec_yds":180,"rec_td":2}'),
  -- RB: 90 rush (9) + 1 TD (6) + 2 rec (1) + 15 rec yds (1.5) - 1 fumble lost (-2)
  ('RB line', 15.50, '{"player_id":4,"season":2027,"week":1,"rush_yds":90,"rush_td":1,"rec":2,"rec_yds":15,"fumbles_lost":1}'),
  -- UFL extra-point tries: 2-pt (2) + 3-pt (3)
  ('conversions', 5.00, '{"player_id":5,"season":2027,"week":1,"conv_2pt":1,"conv_3pt":1}'),
  -- K: 3 PAT (3) - 1 PAT miss (-1) + FG 0-39 (3) + 40-49 (4) + 50-59 (5) + 60+ (7) - 1 FG miss (-1)
  ('K line', 20.00, '{"player_id":6,"season":2027,"week":1,"pat_made":3,"pat_missed":1,"fg_0_39":1,"fg_40_49":1,"fg_50_59":1,"fg_60_plus":1,"fg_missed":1}'),
  -- DST: 2.5 sacks + INT (2) + TD (6) + 2 fumble rec (4) + 17 allowed (1) + safety (2) + block (2)
  ('DST line', 19.50, '{"player_id":7,"season":2027,"week":1,"sacks":2.5,"def_int":1,"def_td":1,"fumble_rec":2,"points_allowed":17,"safeties":1,"blocked_kicks":1}'),
  ('DST shutout', 10.00, '{"player_id":8,"season":2027,"week":1,"points_allowed":0}'),
  ('DST 6 allowed', 7.00, '{"player_id":8,"season":2027,"week":2,"points_allowed":6}'),
  ('DST 7 allowed', 4.00, '{"player_id":8,"season":2027,"week":3,"points_allowed":7}'),
  ('DST 27 allowed', 0.00, '{"player_id":8,"season":2027,"week":4,"points_allowed":27}'),
  ('DST 34 allowed', -1.00, '{"player_id":8,"season":2027,"week":5,"points_allowed":34}'),
  ('DST 35 allowed', -4.00, '{"player_id":8,"season":2027,"week":6,"points_allowed":35}'),
  ('no points allowed entered', 0.00, '{"player_id":9,"season":2027,"week":1}')
) v(label, expected, stats);

do $$
declare c record; got numeric; bad text := '';
begin
  for c in select * from cases loop
    got := player_points(c.s, default_scoring());
    if got is distinct from c.expected then
      bad := bad || format(E'\n  %s: expected %s, got %s', c.label, c.expected, got);
    end if;
  end loop;
  if bad <> '' then raise exception 'Scoring mismatches:%', bad; end if;
  raise notice '% scoring cases passed', (select count(*) from cases);
end $$;
