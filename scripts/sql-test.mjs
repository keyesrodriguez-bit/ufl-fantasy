// Runs the SQL scoring tests against a throwaway Postgres (CI service or local).
// Pulls the real definitions out of the migration files so tests can't drift from them:
//   player_week_stats (schema-v2), default_scoring() (003), player_points() (006).
// Usage: DATABASE_URL=postgres://... node scripts/sql-test.mjs
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

const read = (f) => readFileSync(new URL(`../supabase/${f}`, import.meta.url), "utf8");
const grab = (text, start, end, label) => {
  const i = text.indexOf(start);
  if (i < 0) throw new Error(`Couldn't find ${label}`);
  const j = text.indexOf(end, i);
  return text.slice(i, j + end.length);
};

const table = grab(read("schema-v2.sql"), "create table player_week_stats (", "\n);", "player_week_stats")
  .replace(/references\s+players\s*\(id\)\s*on delete cascade/i, ""); // no players table in the test DB
const defaultScoring = grab(read("003-phase2-leagues-draft-lineups.sql"), "create or replace function public.default_scoring()", "$$;", "default_scoring()");
const playerPoints = grab(read("006-phase3-scoring-waivers-playoffs.sql"), "create or replace function public.player_points(", "$$;", "player_points()");

const sql = [
  "set client_min_messages = warning; drop schema if exists ufl_test cascade; create schema ufl_test; set search_path = ufl_test, public;",
  table.replace("create table player_week_stats", "create table ufl_test.player_week_stats"),
  defaultScoring.replace("public.default_scoring", "ufl_test.default_scoring"),
  playerPoints.replace("public.player_points", "ufl_test.player_points"),
  read("tests/scoring.sql"),
  "drop schema ufl_test cascade;",
].join("\n\n");

const url = process.env.DATABASE_URL;
if (!url) throw new Error("Set DATABASE_URL to a throwaway Postgres.");
if (/supabase\.(co|com)/.test(url)) throw new Error("Refusing to run tests against a Supabase database.");
const out = execFileSync("psql", [url, "-v", "ON_ERROR_STOP=1", "-q", "-X", "-f", "-"], { input: sql, encoding: "utf8" });
process.stdout.write(out);
console.log("SQL scoring tests passed.");
