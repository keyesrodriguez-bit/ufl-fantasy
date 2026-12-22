-- UFL Fantasy — 023b: waivers run on Wednesdays only, plus a check every 10 minutes for dropped
-- players whose 24 hours are up. Replaces 007's Wed/Thu/Fri schedule. Run AFTER 023. Safe to re-run.
-- cron.schedule() with an existing name updates that job, so its run history (Health check) is kept.
select cron.schedule('ufl-waivers', '0 13 * * 3', $$select public.process_all_waivers();$$);
select cron.schedule('ufl-waiver-clears', '5-55/10 * * * *', $$select public.settle_waivers();$$);

select jobname, schedule, active from cron.job where jobname like 'ufl-waiver%' order by jobname;
