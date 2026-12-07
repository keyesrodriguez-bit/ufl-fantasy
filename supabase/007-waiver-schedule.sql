-- UFL Fantasy — run waivers automatically Wed/Thu/Fri at 9:00 AM Eastern.
-- Uses Supabase's built-in pg_cron. Cron times are UTC: the UFL season
-- (late March–June) is all Eastern Daylight Time, so 9 AM ET = 13:00 UTC.
create extension if not exists pg_cron with schema pg_catalog;

select cron.unschedule(jobid) from cron.job where jobname = 'ufl-waivers';
select cron.schedule('ufl-waivers', '0 13 * * 3,4,5', $$select public.process_all_waivers();$$);

select jobname, schedule, active from cron.job where jobname = 'ufl-waivers';
