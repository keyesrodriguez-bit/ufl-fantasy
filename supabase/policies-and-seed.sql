-- UFL Fantasy — starter access rules + 2026 team seed
-- Run AFTER 2026-12-07-ufl-fantasy-schema-v2.sql.
-- Real-world UFL data is readable by anyone; only admins can write it.
-- League tables stay fully locked (RLS on, no policies) until Phase 2 adds their rules.

alter table profiles          enable row level security;
alter table ufl_teams         enable row level security;
alter table players           enable row level security;
alter table ufl_games         enable row level security;
alter table player_week_stats enable row level security;
alter table stat_weeks        enable row level security;
alter table leagues           enable row level security;
alter table fantasy_teams     enable row level security;
alter table draft_picks       enable row level security;
alter table roster_spots      enable row level security;
alter table lineups           enable row level security;
alter table matchups          enable row level security;
alter table transactions      enable row level security;
alter table waiver_priority   enable row level security;
alter table waiver_claims     enable row level security;

-- Helper: is the signed-in user an admin?
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select is_admin from profiles where id = auth.uid()), false);
$$;

-- Profiles: everyone signed in can see names; you can only edit your own (not the admin flag)
create policy "profiles readable by signed-in users" on profiles
  for select to authenticated using (true);
create policy "insert own profile" on profiles
  for insert to authenticated with check (id = auth.uid() and is_admin = false);
create policy "update own profile" on profiles
  for update to authenticated using (id = auth.uid())
  with check (id = auth.uid() and is_admin = public.is_admin());

-- Real-world UFL data: public read, admin write
create policy "public read" on ufl_teams         for select using (true);
create policy "public read" on players           for select using (true);
create policy "public read" on ufl_games         for select using (true);
create policy "public read" on player_week_stats for select using (true);
create policy "public read" on stat_weeks        for select using (true);

create policy "admin write" on ufl_teams         for all to authenticated using (is_admin()) with check (is_admin());
create policy "admin write" on players           for all to authenticated using (is_admin()) with check (is_admin());
create policy "admin write" on ufl_games         for all to authenticated using (is_admin()) with check (is_admin());
create policy "admin write" on player_week_stats for all to authenticated using (is_admin()) with check (is_admin());
create policy "admin write" on stat_weeks        for all to authenticated using (is_admin()) with check (is_admin());

-- Seed: 2026 teams (for the dry run; 2027 teams added once the league confirms them)
insert into ufl_teams (season, name, abbrev) values
  (2026, 'Birmingham Stallions',  'BHAM'),
  (2026, 'Columbus Aviators',     'CLB'),
  (2026, 'Dallas Renegades',      'DAL'),
  (2026, 'DC Defenders',          'DC'),
  (2026, 'Houston Gamblers',      'HOU'),
  (2026, 'Louisville Kings',      'LOU'),
  (2026, 'Orlando Storm',         'ORL'),
  (2026, 'St. Louis Battlehawks', 'STL');

-- One DST unit per team
insert into players (season, full_name, position, kind, ufl_team_id)
select season, name || ' DST', 'DST', 'team_unit', id from ufl_teams where season = 2026;
