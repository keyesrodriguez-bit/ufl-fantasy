# UFL Fantasy

Redraft, head-to-head fantasy football for the United Football League (spring league). Built for a 4–8 team friends league.

**Stack:** Next.js 16 (App Router, TypeScript, Tailwind) · Supabase (Postgres + Auth) · Vercel (Hobby)

## Run locally

```bash
cp .env.example .env.local   # fill in the publishable key from Supabase → Settings → API Keys
npm install
npm run dev
```

## Project docs

- `docs/rules-spec-v2.md`: league rules (roster, scoring, waivers, playoffs)
- `supabase/schema-v2.sql`: database tables
- `supabase/policies-and-seed.sql`: Row Level Security rules + 2026 team seed
- `supabase/003-phase2-leagues-draft-lineups.sql`: league, draft, lineup and schedule logic (database functions)
- `supabase/005-position-limits.sql`: per-position roster limits
- `supabase/006-phase3-scoring-waivers-playoffs.sql`: scoring, finalize week, standings, waivers, drops, trades, playoffs
- `supabase/007-waiver-schedule.sql`: first waiver schedule (Wed/Thu/Fri), replaced by 023b
- `supabase/023-free-agents-and-weekly-waivers.sql` + `023b-waiver-schedule.sql`: free agents added right away; waivers run Wed 9 AM ET, or 24 hours after a drop
- `supabase/004-test-players.sql`: fake test players for the 2026 dry run (`delete from players where is_test;` removes them)
- `supabase/013-playoff-fixes.sql`: final hosted by the higher seed; stat fixes after the playoffs keep playoff scores

## Tests

`npm test` (unit), `npm run typecheck`, and `DATABASE_URL=postgres://… npm run test:sql` (needs a throwaway
Postgres + `psql`; refuses Supabase URLs). `test:sql` runs the scoring checks, a full-season playoff simulation
on every real migration (`scripts/sql-full.mjs` + `supabase/tests/playoffs.sql`), and the backup-restore test.
CI runs all of it on every push.

**Whole app on your computer, no Supabase:** `scripts/e2e/start.mjs` (needs Postgres and the PostgREST binary;
instructions at the top of the file) starts it with a demo league and a sign-in that takes any password.

## Restoring a backup

Backups come from Admin → Users & backup → **Download backup** (`YYYY-MM-DD-ufl-fantasy-backup.json`).
`scripts/restore.mjs` empties every table in the backup and refills it in one transaction, then checks row counts.
**Without `--apply` it only rehearses and rolls back.**

Easiest (no tools to install): make a SQL file and run it in the Supabase SQL editor.

```bash
node scripts/restore.mjs 2027-03-22-ufl-fantasy-backup.json --sql-out restore.sql          # rehearsal: run it, read the notices
node scripts/restore.mjs 2027-03-22-ufl-fantasy-backup.json --sql-out restore.sql --apply  # the real thing
```

With `psql` and the database connection string: `DATABASE_URL=… node scripts/restore.mjs <file> --allow-supabase`
(rehearsal), then add `--apply`. Restoring into a **new** Supabase project: run every migration first, add
`--recreate-accounts` (accounts come back without passwords), then set temporary passwords in Admin → Users.
Never commit backup files.

## Status

- [x] Phase 0/1: rules, schema, database live
- [x] Phase 2: logins, leagues, draft room, lineups
- [x] Phase 3: stat entry, scoring, standings, waivers, drops, trades, playoffs
- [ ] Phase 4: dry run on the 2026 season
- [ ] Phase 5: launch for the 2027 season (draft week Mar 22–25)
