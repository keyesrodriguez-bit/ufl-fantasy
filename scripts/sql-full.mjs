// Loads the WHOLE database (every migration, in order) into a brand-new throwaway
// Postgres database, then runs the given SQL test files against it.
// Supabase-only pieces (auth, roles, pg_cron) come from supabase/tests/supabase-stubs.sql.
//
// Usage:  DATABASE_URL=postgres://... node scripts/sql-full.mjs supabase/tests/playoffs.sql [...]
// Exports loadFullDb() for other scripts (e.g. the restore test).
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = new URL("../", import.meta.url);
const read = (f) => readFileSync(new URL(f, root), "utf8");

// Order matters. 007 and 021b (pg_cron schedules) are skipped: pg_cron/pg_net only exist on Supabase.
export const MIGRATIONS = [
  "supabase/schema-v2.sql",
  "supabase/policies-and-seed.sql",
  "supabase/003-phase2-leagues-draft-lineups.sql",
  "supabase/004-test-players.sql",
  "supabase/005-position-limits.sql",
  "supabase/006-phase3-scoring-waivers-playoffs.sql",
  "supabase/008-waiver-slot-inherit.sql",
  "supabase/009-player-season-points.sql",
  "supabase/010-player-week-points.sql",
  "supabase/011-ops-and-accounts.sql",
  "supabase/012-claim-roster-rules.sql",
  "supabase/013-playoff-fixes.sql",
  "supabase/014-final-week-lineups-and-health.sql",
  "supabase/015-member-trades.sql",
  "supabase/016-push-notifications.sql",
  "supabase/017-push-keys-fix.sql",
  "supabase/018-late-draft-scores.sql",
  "supabase/019-usage-stats.sql",
  "supabase/020-waiver-carryover-and-privacy.sql",
  "supabase/021-automatic-scoring.sql",
  "supabase/022-draft-clock-queue-autopick.sql",
  "supabase/023-free-agents-and-weekly-waivers.sql",
  "supabase/024-auto-subs.sql",
];

export function guardUrl(url) {
  if (!url) throw new Error("Set DATABASE_URL to a throwaway Postgres.");
  if (/supabase\.(co|com)/.test(url)) throw new Error("Refusing to run tests against a Supabase database.");
}

export function psql(url, sql, extra = []) {
  return execFileSync("psql", [url, "-v", "ON_ERROR_STOP=1", "-q", "-X", ...extra, "-f", "-"], {
    input: sql,
    encoding: "utf8",
    stdio: ["pipe", "pipe", "pipe"],
  });
}

// Creates a fresh database next to DATABASE_URL's and loads everything. Returns its URL.
export function loadFullDb(baseUrl, name) {
  guardUrl(baseUrl);
  const u = new URL(baseUrl);
  psql(baseUrl, `drop database if exists ${name} with (force); create database ${name};`);
  u.pathname = `/${name}`;
  const url = u.toString();
  const sql = [
    "set client_min_messages = warning;",
    read("supabase/tests/supabase-stubs.sql"),
    ...MIGRATIONS.map((f) => `-- ${f}\n${read(f)}`),
  ].join("\n\n");
  psql(url, sql);
  return url;
}

export function dropDb(baseUrl, name) {
  psql(baseUrl, `drop database if exists ${name} with (force);`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const base = process.env.DATABASE_URL;
  const tests = process.argv.slice(2);
  if (!tests.length) throw new Error("Pass at least one SQL test file.");
  const name = "ufl_full_test";
  const url = loadFullDb(base, name);
  try {
    for (const t of tests) {
      process.stdout.write(psql(url, `set client_min_messages = warning;\n${read(t)}`));
      console.log(`${t} passed.`);
    }
  } finally {
    dropDb(base, name);
  }
}
