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
- `supabase/007-waiver-schedule.sql`: automatic waiver runs Wed/Thu/Fri 9 AM ET (pg_cron)
- `supabase/004-test-players.sql`: fake test players for the 2026 dry run (`delete from players where is_test;` removes them)

## Status

- [x] Phase 0/1: rules, schema, database live
- [x] Phase 2: logins, leagues, draft room, lineups
- [x] Phase 3: stat entry, scoring, standings, waivers, drops, trades, playoffs
- [ ] Phase 4: dry run on the 2026 season
- [ ] Phase 5: launch for the 2027 season (draft week Mar 22–25)
