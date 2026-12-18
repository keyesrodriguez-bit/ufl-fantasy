// End-to-end test for scripts/restore.mjs on throwaway Postgres (all real migrations).
//  1. Seed a league, export a backup with the real admin_export().
//  2. Damage the data; a rehearsal must change nothing; --apply must bring back an identical export.
//  3. New rows still get fresh ids (counters moved past restored rows).
//  4. Restore into a brand-new database: refuses without --recreate-accounts, works with it.
//  5. Refuses a Supabase URL without --allow-supabase; rejects files that aren't backups.
// Usage: DATABASE_URL=postgres://... node scripts/restore-test.mjs
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { loadFullDb, dropDb, psql, guardUrl } from "./sql-full.mjs";
import { parseBackup } from "./restore.mjs";

const base = process.env.DATABASE_URL;
guardUrl(base);
const dir = mkdtempSync(join(tmpdir(), "ufl-restore-"));
const ADMIN = "00000000-0000-0000-0000-00000000a001";
const asAdmin = `select set_config('request.jwt.claims', '{"sub":"${ADMIN}"}', false);`;

const exportFrom = (url) => {
  const out = psql(url, `${asAdmin}\nselect admin_export();`, ["-At"]).trim().split("\n").pop();
  return JSON.parse(out);
};
// Comparable form: drop the export time, sort rows inside each table.
const norm = (doc) => ({
  auth_users: [...doc.auth_users].map((u) => JSON.stringify([u.id, u.email])).sort(),
  tables: Object.fromEntries(
    Object.entries(doc.tables).map(([t, rows]) => [t, rows.map((r) => JSON.stringify(r, Object.keys(r).sort())).sort()]),
  ),
});
const restore = (url, file, extra = [], env = {}) =>
  execFileSync("node", ["scripts/restore.mjs", file, ...extra], {
    encoding: "utf8",
    env: { ...process.env, DATABASE_URL: url, ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
const fails = (fn, re, label) => {
  try {
    fn();
  } catch (e) {
    const msg = `${e.stderr ?? ""}${e.message}`;
    assert.match(msg, re, label);
    return;
  }
  assert.fail(`${label}: expected a failure`);
};

const A = "ufl_restore_a";
const B = "ufl_restore_b";
const urlA = loadFullDb(base, A);
try {
  psql(urlA, readFileSync(new URL("../supabase/tests/restore-seed.sql", import.meta.url), "utf8"));
  const original = exportFrom(urlA);
  const file = join(dir, "2026-12-17-ufl-fantasy-backup.json");
  writeFileSync(file, JSON.stringify(original));
  assert.ok(original.tables.matchups.length > 0 && original.tables.waiver_claims.length === 1, "seed has data");
  assert.equal(original.auth_users.length, 4, "seed has 4 accounts");
  console.log("✓ backup exported");

  // Damage.
  psql(urlA, `
    delete from waiver_claims; delete from transactions;
    update matchups set home_points = 0;
    update leagues set name = 'Oops';
    insert into players (season, full_name, position) values (2096, 'Junk Player', 'RB');`);
  const damaged = norm(exportFrom(urlA));
  assert.notDeepEqual(damaged, norm(original), "damage really changed the data");

  restore(urlA, file);
  assert.deepEqual(norm(exportFrom(urlA)), damaged, "rehearsal changed nothing");
  console.log("✓ rehearsal rolls back");

  restore(urlA, file, ["--apply"]);
  assert.deepEqual(norm(exportFrom(urlA)), norm(original), "apply restores identical data");
  console.log("✓ --apply restores identical data");

  // Counters: a new row must not collide with a restored id.
  const maxMatchup = Math.max(...original.tables.matchups.map((m) => m.id));
  const newId = Number(
    psql(urlA, `insert into matchups (league_id, week, home_team_id, away_team_id)
      select league_id, 7, home_team_id, away_team_id from matchups limit 1 returning id;`, ["-At"]).trim(),
  );
  assert.ok(newId > maxMatchup, `new matchup id ${newId} > ${maxMatchup}`);
  console.log("✓ id counters moved past restored rows");

  // Fresh database (like a new Supabase project): accounts don't exist there.
  const urlB = loadFullDb(base, B);
  try {
    fails(() => restore(urlB, file, ["--apply"]), /not in this database.*--recreate-accounts/, "fresh DB needs --recreate-accounts");
    restore(urlB, file, ["--apply", "--recreate-accounts"]);
    assert.deepEqual(norm(exportFrom(urlB)), norm(original), "fresh-DB restore matches");
    console.log("✓ restore into a fresh database with --recreate-accounts");
  } finally {
    dropDb(base, B);
  }

  // SQL file mode writes a rehearsal unless --apply.
  const sqlFile = join(dir, "restore.sql");
  restore("", file, ["--sql-out", sqlFile]);
  assert.match(readFileSync(sqlFile, "utf8"), /rollback; -- rehearsal/, "sql-out defaults to rehearsal");
  console.log("✓ --sql-out writes a rehearsal script");

  fails(() => restore("postgresql://postgres:x@db.abc.supabase.co:5432/postgres", file), /--allow-supabase/, "Supabase guard");
  assert.throws(() => parseBackup('{"format":"something-else"}'), /Not a UFL Fantasy backup/);
  assert.throws(() => parseBackup("not json"), /valid JSON/);
  console.log("✓ guards: Supabase URL, wrong file");
  console.log("Restore tests passed.");
} finally {
  dropDb(base, A);
}
