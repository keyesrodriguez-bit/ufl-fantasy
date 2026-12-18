// Restore a backup made with Admin → Users & backup → "Download backup"
// (YYYY-MM-DD-ufl-fantasy-backup.json, format "ufl-fantasy-backup-v1").
//
// Every app table in the backup is emptied and refilled from the file, in one transaction,
// in foreign-key order; id counters are moved past the restored rows; row counts are checked.
// Tables in the database that aren't in the backup are left alone (unless they reference a
// restored table, in which case Postgres empties them too and the script says so).
//
// SAFE BY DEFAULT: without --apply it does a full rehearsal and then rolls everything back.
//
// Usage
//   node scripts/restore.mjs <backup.json>                     rehearse (DATABASE_URL)
//   node scripts/restore.mjs <backup.json> --apply             restore for real
//   node scripts/restore.mjs <backup.json> --sql-out file.sql  just write the SQL (paste into
//                                                              the Supabase SQL editor; no psql needed)
// Options
//   --recreate-accounts  accounts in the backup that are missing from the database are recreated
//                        (id + email, no password). Needed when restoring into a NEW Supabase project.
//                        Afterwards set temporary passwords in Admin → Users.
//   --allow-supabase     required to point DATABASE_URL at a supabase.co database. Rehearse first.
import { readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";

export const FORMAT = "ufl-fantasy-backup-v1";

export function parseBackup(text) {
  let doc;
  try {
    doc = JSON.parse(text);
  } catch {
    throw new Error("That file isn't valid JSON.");
  }
  if (doc?.format !== FORMAT) throw new Error(`Not a UFL Fantasy backup (format should be "${FORMAT}").`);
  if (!doc.tables || typeof doc.tables !== "object") throw new Error("Backup has no tables.");
  for (const [name, rows] of Object.entries(doc.tables)) {
    if (!/^[a-z_][a-z0-9_]*$/.test(name)) throw new Error(`Odd table name in backup: ${name}`);
    if (!Array.isArray(rows)) throw new Error(`Table ${name} isn't a list of rows.`);
  }
  if (!Array.isArray(doc.auth_users)) throw new Error("Backup has no account list.");
  return doc;
}

// The whole restore as one SQL script. apply=false ends in ROLLBACK (rehearsal).
export function buildRestoreSql(doc, { apply = false, recreateAccounts = false } = {}) {
  const json = JSON.stringify({ tables: doc.tables, auth_users: doc.auth_users });
  if (json.includes("$restore$")) throw new Error("Backup text contains $restore$; can't quote it safely.");
  let tag;
  do tag = `bk_${randomBytes(6).toString("hex")}`; while (json.includes(tag));
  return `-- UFL Fantasy restore of backup exported ${doc.exported_at ?? "(unknown time)"}
-- Mode: ${apply ? "APPLY (commits)" : "REHEARSAL (rolls back)"}${recreateAccounts ? ", recreate missing accounts" : ""}
begin;
do $restore$
declare
  doc jsonb := $${tag}$${json}$${tag}$::jsonb;
  v_recreate boolean := ${recreateAccounts ? "true" : "false"};
  v_tables text[];
  v_done text[] := '{}';
  v_t text;
  v_cols text;
  v_progress boolean;
  v_missing text;
  v_n bigint;
  v_seq record;
  v_has_cols text[];
  u record;
begin
  select array_agg(k order by k) into v_tables from jsonb_object_keys(doc->'tables') k;

  -- 1. Every table in the backup must exist here (run the migrations first).
  select string_agg(t, ', ') into v_missing from unnest(v_tables) t
  where to_regclass(format('public.%I', t)) is null;
  if v_missing is not null then
    raise exception 'These backup tables don''t exist in this database: %. Run the migrations first.', v_missing;
  end if;
  select string_agg(c.relname, ', ' order by c.relname) into v_missing
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind in ('r', 'p') and c.relname <> all (v_tables);
  if v_missing is not null then raise notice 'Not in the backup, left as is: %', v_missing; end if;

  -- 2. Accounts (auth.users). Profiles point at them, so they must exist before profiles.
  select array_agg(column_name::text) into v_has_cols
  from information_schema.columns where table_schema = 'auth' and table_name = 'users';
  for u in select * from jsonb_to_recordset(doc->'auth_users') as x(id uuid, email text, created_at timestamptz) loop
    if not exists (select 1 from auth.users where id = u.id) then
      if not v_recreate then
        raise exception 'Account % (%) is in the backup but not in this database. Re-run with --recreate-accounts.', u.email, u.id;
      end if;
      insert into auth.users (id, email, created_at) values (u.id, u.email, coalesce(u.created_at, now()));
      -- Fields Supabase Auth expects on a real account (only those this database has).
      if 'aud' = any (v_has_cols) then
        execute 'update auth.users set aud = ''authenticated'', role = ''authenticated'' where id = $1' using u.id;
      end if;
      if 'instance_id' = any (v_has_cols) then
        execute 'update auth.users set instance_id = ''00000000-0000-0000-0000-000000000000'' where id = $1' using u.id;
      end if;
      if 'email_confirmed_at' = any (v_has_cols) then
        execute 'update auth.users set email_confirmed_at = now() where id = $1' using u.id;
      end if;
      if 'raw_app_meta_data' = any (v_has_cols) then
        execute 'update auth.users set raw_app_meta_data = ''{"provider":"email","providers":["email"]}''::jsonb where id = $1' using u.id;
      end if;
      raise notice 'Recreated account % — set a temporary password in Admin → Users.', u.email;
    end if;
  end loop;

  -- 3. Empty the backup's tables (CASCADE also empties tables that point at them).
  execute (select 'truncate table ' || string_agg(format('public.%I', t), ', ') || ' restart identity cascade' from unnest(v_tables) t);

  -- 4. Refill parents before children (foreign-key order). Only columns both sides have;
  --    columns the backup lacks get their defaults.
  loop
    v_progress := false;
    foreach v_t in array v_tables loop
      continue when v_t = any (v_done);
      -- Wait while a parent table (in the backup, not yet filled, not itself) is pending.
      continue when exists (
        select 1 from pg_constraint fk
        join pg_class ch on ch.oid = fk.conrelid join pg_namespace chn on chn.oid = ch.relnamespace
        join pg_class pa on pa.oid = fk.confrelid join pg_namespace pan on pan.oid = pa.relnamespace
        where fk.contype = 'f' and chn.nspname = 'public' and ch.relname = v_t
          and pan.nspname = 'public' and pa.relname <> v_t
          and pa.relname = any (v_tables) and not (pa.relname = any (v_done)));

      select string_agg(format('%I', a.attname), ', ' order by a.attnum) into v_cols
      from pg_attribute a
      where a.attrelid = format('public.%I', v_t)::regclass and a.attnum > 0 and not a.attisdropped
        and a.attgenerated = ''
        and exists (select 1 from jsonb_array_elements(doc->'tables'->v_t) r where r ? a.attname);
      if v_cols is not null then
        execute format('insert into public.%I (%s) select %s from jsonb_populate_recordset(null::public.%I, $1)',
                       v_t, v_cols, v_cols, v_t)
          using doc->'tables'->v_t;
      end if;
      v_done := v_done || v_t;
      v_progress := true;
    end loop;
    exit when cardinality(v_done) = cardinality(v_tables);
    if not v_progress then raise exception 'Couldn''t order tables by foreign keys (circular?).'; end if;
  end loop;

  -- 5. Move id counters past the restored rows so new rows don't collide.
  for v_seq in
    select c.relname as tbl, a.attname as col, pg_get_serial_sequence(format('public.%I', c.relname), a.attname) as seq
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
    where n.nspname = 'public' and c.relname = any (v_tables)
      and pg_get_serial_sequence(format('public.%I', c.relname), a.attname) is not null
  loop
    execute format('select max(%I) from public.%I', v_seq.col, v_seq.tbl) into v_n;
    if v_n is null then
      perform setval(v_seq.seq, 1, false);
    else
      perform setval(v_seq.seq, v_n, true);
    end if;
  end loop;

  -- 6. Check every table has exactly the backup's row count.
  foreach v_t in array v_tables loop
    execute format('select count(*) from public.%I', v_t) into v_n;
    if v_n <> jsonb_array_length(doc->'tables'->v_t) then
      raise exception 'Row count mismatch in %: expected %, got %', v_t, jsonb_array_length(doc->'tables'->v_t), v_n;
    end if;
    raise notice 'Restored % (% rows)', v_t, v_n;
  end loop;
end $restore$;
${apply ? "commit;" : "rollback; -- rehearsal: nothing was changed"}
`;
}

function main(argv) {
  const args = argv.filter((a) => !a.startsWith("--"));
  const flag = (f) => argv.includes(f);
  const outIdx = argv.indexOf("--sql-out");
  const sqlOut = outIdx >= 0 ? argv[outIdx + 1] : null;
  const file = args.find((a) => a !== sqlOut);
  if (!file) {
    console.error("Usage: node scripts/restore.mjs <backup.json> [--apply] [--recreate-accounts] [--sql-out file.sql] [--allow-supabase]");
    process.exit(2);
  }
  const doc = parseBackup(readFileSync(file, "utf8"));
  const apply = flag("--apply");
  const sql = buildRestoreSql(doc, { apply, recreateAccounts: flag("--recreate-accounts") });
  const counts = Object.entries(doc.tables).map(([t, r]) => `${t} ${r.length}`).join(", ");
  console.log(`Backup from ${doc.exported_at ?? "?"}: ${doc.auth_users.length} accounts; ${counts}`);

  if (sqlOut) {
    writeFileSync(sqlOut, sql);
    console.log(`Wrote ${sqlOut} (${apply ? "APPLY" : "REHEARSAL — ends in rollback; add --apply for the real one"}).`);
    return;
  }
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("Set DATABASE_URL (or use --sql-out to get a SQL file instead).");
  if (/supabase\.(co|com)/.test(url) && !flag("--allow-supabase")) {
    throw new Error("DATABASE_URL is a Supabase database. Add --allow-supabase if you really mean it (rehearse first).");
  }
  const out = execFileSync("psql", [url, "-v", "ON_ERROR_STOP=1", "-q", "-X", "-f", "-"], {
    input: sql,
    encoding: "utf8",
    stdio: ["pipe", "inherit", "inherit"],
  });
  if (out) process.stdout.write(out);
  console.log(apply ? "Restore committed." : "Rehearsal passed. Nothing was changed. Re-run with --apply to restore.");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    console.error(`Restore failed: ${e.message}`);
    process.exit(1);
  }
}
