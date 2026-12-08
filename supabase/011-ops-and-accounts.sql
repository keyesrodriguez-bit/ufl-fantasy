-- UFL Fantasy — 011: ops safety net + commissioner account tools.
--   ops_health()          health summary for /api/health: database up + waiver cron status
--   admin_export()        admin only: JSON backup of every app table (Admin → Backup)
--   admin_list_users()    admin only: every account with email, last sign-in and teams
--   admin_set_password()  admin only: set a temporary password for someone locked out
--                         (built-in email is off, so "forgot password" emails can't reach friends)
-- Run AFTER 001–010. Safe to re-run.

-- ---------------------------------------------------------------------------
-- Health: safe to expose (no league data, just job status), so the public
-- /api/health endpoint and the GitHub "Health check" workflow can call it.
create or replace function public.ops_health()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_jobid bigint; v_schedule text; v_active boolean;
  v_status text; v_started timestamptz; v_ended timestamptz; v_msg text;
begin
  select j.jobid, j.schedule, j.active into v_jobid, v_schedule, v_active
  from cron.job j where j.jobname = 'ufl-waivers';

  if v_jobid is not null then
    select d.status, d.start_time, d.end_time, left(coalesce(d.return_message, ''), 200)
      into v_status, v_started, v_ended, v_msg
    from cron.job_run_details d where d.jobid = v_jobid
    order by d.start_time desc limit 1;
  end if;

  return jsonb_build_object(
    'db_time', now(),
    'waiver_job', case when v_jobid is null then null
                       else jsonb_build_object('schedule', v_schedule, 'active', v_active) end,
    'last_waiver_run', case when v_status is null then null
                            else jsonb_build_object('status', v_status, 'started', v_started, 'ended', v_ended, 'message', v_msg) end
  );
end $$;

revoke execute on function public.ops_health() from public;
grant execute on function public.ops_health() to anon, authenticated;

-- ---------------------------------------------------------------------------
-- Backup: every table in the public schema as JSON, plus account ids/emails
-- (never password hashes). One call, so no 1000-row API limit applies.
create or replace function public.admin_export()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_tables jsonb := '{}'::jsonb;
  v_name text;
  v_rows jsonb;
begin
  if not is_admin() then raise exception 'Admins only.'; end if;

  for v_name in
    select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p') order by c.relname
  loop
    execute format('select coalesce(jsonb_agg(to_jsonb(t)), ''[]''::jsonb) from public.%I t', v_name) into v_rows;
    v_tables := v_tables || jsonb_build_object(v_name, v_rows);
  end loop;

  return jsonb_build_object(
    'format', 'ufl-fantasy-backup-v1',
    'exported_at', now(),
    'auth_users', (select coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'email', u.email, 'created_at', u.created_at) order by u.created_at), '[]'::jsonb)
                   from auth.users u),
    'tables', v_tables
  );
end $$;

-- ---------------------------------------------------------------------------
-- Accounts list for Admin → Users.
create or replace function public.admin_list_users()
returns table (id uuid, email text, display_name text, is_admin boolean,
               created_at timestamptz, last_sign_in_at timestamptz, teams text)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  return query
  select u.id, u.email::text, p.display_name, coalesce(p.is_admin, false),
         u.created_at, u.last_sign_in_at,
         (select string_agg(ft.name || ' · ' || l.name, ', ' order by l.name)
            from fantasy_teams ft join leagues l on l.id = ft.league_id
           where ft.owner_id = u.id)
  from auth.users u
  left join profiles p on p.id = u.id
  order by lower(coalesce(p.display_name, u.email::text));
end $$;

-- ---------------------------------------------------------------------------
-- Temporary password. Same bcrypt format Supabase Auth uses ($2a$, cost 10).
-- Returns the account's email so the admin page can confirm who was reset.
create or replace function public.admin_set_password(p_user uuid, p_password text)
returns text language plpgsql volatile security definer set search_path = public as $$
declare v_email text;
begin
  if not is_admin() then raise exception 'Admins only.'; end if;
  if length(coalesce(p_password, '')) < 8 then raise exception 'Password must be at least 8 characters.'; end if;
  if octet_length(p_password) > 72 then raise exception 'Password must be 72 characters or fewer.'; end if;

  update auth.users
     set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf', 10)),
         updated_at = now()
   where id = p_user
  returning email into v_email;

  if not found then raise exception 'No account with that id.'; end if;
  return v_email;
end $$;

revoke execute on function public.admin_export() from public, anon;
revoke execute on function public.admin_list_users() from public, anon;
revoke execute on function public.admin_set_password(uuid, text) from public, anon;
grant execute on function public.admin_export() to authenticated;
grant execute on function public.admin_list_users() to authenticated;
grant execute on function public.admin_set_password(uuid, text) to authenticated;

select 'ok' as "011 applied";
