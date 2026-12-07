-- UFL Fantasy — placeholder TEST players for the 2026 dry run.
-- Clearly fake names, flagged is_test = true. Remove any time with:
--   delete from players where is_test;
-- (Do that before a real 2026/2027 draft; it fails if a test player is on a roster.)

insert into players (season, full_name, position, kind, ufl_team_id, is_test)
select t.season,
       t.abbrev || ' ' || pos.p || n.i || ' (test)',
       pos.p::fantasy_pos, 'individual', t.id, true
from ufl_teams t
cross join (values ('QB', 2), ('RB', 4), ('WR', 6), ('TE', 2), ('K', 1)) as pos(p, cnt)
cross join lateral generate_series(1, pos.cnt) as n(i)
where t.season = 2026
  and not exists (select 1 from players x where x.is_test and x.ufl_team_id = t.id);
