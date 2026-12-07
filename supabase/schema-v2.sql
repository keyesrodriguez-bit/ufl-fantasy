-- UFL Fantasy — database schema v0.2 (Postgres / Supabase)
-- Matches 2026-12-07-ufl-fantasy-rules-spec-v2.md
-- v0.2: individual QB/K (DST is the only team unit), standings-based waivers
-- Stats are GLOBAL (entered once by an admin, shared by every league).

-- ============================================================
-- Users
-- ============================================================
create table profiles (
  id            uuid primary key references auth.users (id) on delete cascade,
  display_name  text not null,
  is_admin      boolean not null default false,   -- can enter stats / manage UFL data
  created_at    timestamptz not null default now()
);

-- ============================================================
-- Real-world UFL data
-- ============================================================
create table ufl_teams (
  id          serial primary key,
  season      int  not null,
  name        text not null,               -- "Orlando Storm"
  abbrev      text not null,               -- "ORL"
  unique (season, abbrev)
);

create type player_kind as enum ('individual', 'team_unit');
create type fantasy_pos as enum ('QB', 'RB', 'WR', 'TE', 'K', 'DST');

-- Individuals (QB/RB/WR/TE/K) AND team DST units live in one table,
-- so drafting, rosters, lineups and stats all work the same way.
create table players (
  id           serial primary key,
  season       int not null,
  full_name    text not null,              -- "Orlando Storm DST" for units
  position     fantasy_pos not null,
  kind         player_kind not null default 'individual',
  ufl_team_id  int references ufl_teams (id),
  status       text not null default 'active',  -- active / injured / released
  constraint unit_positions check (
    (kind = 'team_unit'  and position = 'DST') or
    (kind = 'individual' and position <> 'DST')
  )
);
create unique index one_unit_per_team on players (ufl_team_id, position) where kind = 'team_unit';

create table ufl_games (
  id            serial primary key,
  season        int not null,
  week          int not null check (week between 1 and 10),
  home_team_id  int not null references ufl_teams (id),
  away_team_id  int not null references ufl_teams (id),
  kickoff_at    timestamptz not null,       -- drives lineup lock
  home_score    int,                        -- official final score (incl. OT)
  away_score    int,
  is_final      boolean not null default false
);

-- One row per player (or unit) per week. Includes OT shootout
-- conversions (each successful one is logged in conv_2pt).
create table player_week_stats (
  player_id      int not null references players (id) on delete cascade,
  season         int not null,
  week           int not null,
  -- offense
  pass_yds       int not null default 0,
  pass_td        int not null default 0,
  pass_int       int not null default 0,
  rush_yds       int not null default 0,
  rush_td        int not null default 0,
  rec            int not null default 0,
  rec_yds        int not null default 0,
  rec_td         int not null default 0,
  fumbles_lost   int not null default 0,
  conv_2pt       int not null default 0,
  conv_3pt       int not null default 0,
  -- kicking
  pat_made       int not null default 0,
  pat_missed     int not null default 0,
  fg_0_39        int not null default 0,
  fg_40_49       int not null default 0,
  fg_50_59       int not null default 0,
  fg_60_plus     int not null default 0,
  fg_missed      int not null default 0,
  -- defense / special teams
  sacks          numeric(4,1) not null default 0,
  def_int        int not null default 0,
  fumble_rec     int not null default 0,
  def_td         int not null default 0,   -- defensive + return TDs
  safeties       int not null default 0,
  blocked_kicks  int not null default 0,
  points_allowed int,                      -- DST only; official final score incl. OT
  primary key (player_id, season, week)
);

create table stat_weeks (                  -- admin marks a week "final" to lock scoring
  season    int not null,
  week      int not null,
  is_final  boolean not null default false,
  primary key (season, week)
);

-- ============================================================
-- Fantasy leagues
-- ============================================================
create table leagues (
  id               uuid primary key default gen_random_uuid(),
  name             text not null,
  season           int  not null,
  commissioner_id  uuid not null references profiles (id),
  invite_code      text not null unique,
  max_teams        int  not null check (max_teams between 4 and 8),
  settings         jsonb not null,   -- roster slots, max 1 QB/K/DST, bench 4, playoff + waiver run times
  scoring          jsonb not null,   -- point values from the rules spec
  draft_status     text not null default 'not_started',  -- not_started / in_progress / done
  created_at       timestamptz not null default now()
);

create table fantasy_teams (
  id          uuid primary key default gen_random_uuid(),
  league_id   uuid not null references leagues (id) on delete cascade,
  owner_id    uuid not null references profiles (id),
  name        text not null,
  draft_slot  int,
  unique (league_id, owner_id),
  unique (league_id, draft_slot)
);

create table draft_picks (
  league_id        uuid not null references leagues (id) on delete cascade,
  overall_pick     int  not null,
  round            int  not null,
  fantasy_team_id  uuid not null references fantasy_teams (id),
  player_id        int  references players (id),     -- null until made
  made_at          timestamptz,
  primary key (league_id, overall_pick),
  unique (league_id, player_id)
);

-- Current rosters. A player can be on only one team per league.
create table roster_spots (
  league_id        uuid not null references leagues (id) on delete cascade,
  fantasy_team_id  uuid not null references fantasy_teams (id) on delete cascade,
  player_id        int  not null references players (id),
  acquired_via     text not null,           -- draft / free_agent / trade
  acquired_at      timestamptz not null default now(),
  primary key (league_id, player_id)
);

create table lineups (
  fantasy_team_id  uuid not null references fantasy_teams (id) on delete cascade,
  week             int  not null,
  slot             text not null,            -- 'QB','RB','WR1','WR2','TE','FLEX','K','DST'
  player_id        int  references players (id),
  primary key (fantasy_team_id, week, slot),
  unique (fantasy_team_id, week, player_id)
);

create table matchups (
  id             serial primary key,
  league_id      uuid not null references leagues (id) on delete cascade,
  week           int  not null,
  home_team_id   uuid not null references fantasy_teams (id),
  away_team_id   uuid not null references fantasy_teams (id),
  home_points    numeric(6,2),
  away_points    numeric(6,2),
  is_playoff     boolean not null default false
);

-- Audit trail of every add / drop / trade
create table transactions (
  id               serial primary key,
  league_id        uuid not null references leagues (id) on delete cascade,
  type             text not null,            -- waiver_add / drop / trade / commish_edit
  fantasy_team_id  uuid references fantasy_teams (id),
  player_id        int  references players (id),
  details          jsonb,
  created_by       uuid references profiles (id),
  created_at       timestamptz not null default now()
);

-- ============================================================
-- Waivers (standings-based priority, no first-come free agency)
-- ============================================================
-- Priority for each week, recomputed when the admin finalizes a week:
-- reverse standings (worst record first), tiebreak = fewer points for.
-- Week 1 = reverse draft order. Fixed for the week (no rolling).
create table waiver_priority (
  league_id        uuid not null references leagues (id) on delete cascade,
  week             int  not null,
  fantasy_team_id  uuid not null references fantasy_teams (id) on delete cascade,
  priority         int  not null,            -- 1 = picks first
  primary key (league_id, week, fantasy_team_id),
  unique (league_id, week, priority)
);

create type claim_status as enum ('pending', 'won', 'lost', 'invalid', 'cancelled');

create table waiver_claims (
  id               serial primary key,
  league_id        uuid not null references leagues (id) on delete cascade,
  fantasy_team_id  uuid not null references fantasy_teams (id) on delete cascade,
  week             int  not null,
  add_player_id    int  not null references players (id),
  drop_player_id   int  references players (id),
  team_rank        int  not null,            -- the team's own preference order (1 = top)
  status           claim_status not null default 'pending',
  processed_at     timestamptz,              -- set by the Wed/Thu/Fri 9 AM ET run
  note             text,                     -- why it lost / was invalid
  created_at       timestamptz not null default now(),
  unique (fantasy_team_id, week, team_rank)
);
create index pending_claims on waiver_claims (league_id, week) where status = 'pending';

-- Row-level security policies (members read their league, owners edit
-- their own lineup, admins write stats) are added in the next step.
