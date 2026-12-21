-- UFL Fantasy — 021b: run automatic scoring every 30 minutes (Supabase pg_cron + pg_net).
-- Run AFTER 021 AND after the app with /api/autoscore is live. Safe to re-run.
-- Turn it off with:  select cron.unschedule('ufl-autoscore');
create extension if not exists pg_net;

select cron.unschedule(jobid) from cron.job where jobname = 'ufl-autoscore';
select cron.schedule('ufl-autoscore', '7,37 * * * *', $$select public.autoscore_ping();$$);

select jobname, schedule, active from cron.job where jobname = 'ufl-autoscore';
