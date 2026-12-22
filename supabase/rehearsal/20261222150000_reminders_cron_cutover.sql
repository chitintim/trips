-- CUTOVER STATEMENTS for the reminder engine (W4-B). NOT a migration and never run by a test runner. The coordinator runs these BY HAND, one at a time, LAST, in the order shown,
-- after the migration 20261222150000_reminders.sql is applied and the new functions (email-unsubscribe, auto-chase, payment-notice, receipt-notice) are deployed.
-- Do not paste the whole file: every step is run on its own, and steps 6 and 7 are for trouble only.
-- Nothing here touches the job's command, so the project key stays where it is (never copy it into the repo).

-- 1. See the job as it is now (expected: one row, jobname auto-chase-daily, schedule '0 9 * * *', active). The name is now historic: the job runs hourly from step 2.
select jobid, jobname, schedule, active from cron.job where jobname = 'auto-chase-daily';

-- 1b. Release window: put the new engine in 'digest_preview' (the update fails loudly if the migration's mode check does not allow it). In this mode it behaves as live EXCEPT that the daily
--     summary email is only planned: waitlist offers, receipt notices and "We have an answer" ARE sent.
update public.reminder_engine_config set mode = 'digest_preview', updated_at = now();

-- 2. Run the engine every hour. In 'digest_preview' it sends the things above and only PLANS the daily summary (reminder_run_log.plan).
select cron.alter_job((select jobid from cron.job where jobname = 'auto-chase-daily'), schedule := '0 * * * *');

-- 3. After about 24 hours, read what the daily summary WOULD have said (user ids, trip ids, kinds, subjects; no addresses) and check it looks right, and that what was really sent is expected:
select run_at, mode, ok, counts, error from public.reminder_run_log order by run_at desc limit 30;
select run_at, jsonb_pretty(plan) from public.reminder_run_log where plan is not null order by run_at desc limit 5;

-- 4. GO LIVE (only after step 3 looked right). One statement:
update public.reminder_engine_config set mode = 'live', updated_at = now();

-- 5. NEW TRIPS START WITH REMINDERS ON (only after step 4). This is the column default the migration deliberately does NOT set: the OLD auto-chase ignores dry_run and would email a new trip.
--    Existing trips are not touched. Note the time you run it: the rollback (step 7) needs it.
alter table public.trips alter column chase_settings set default '{"enabled": true, "action_reminders": true, "auto_decide": false}'::jsonb;
select now() as default_switched_on_at;

-- 6. KILL SWITCH (use at the first sign of wrong emails). Either of these, the first is quicker to undo and keeps the schedule:
update public.reminder_engine_config set mode = 'off', updated_at = now();                       -- the engine does nothing at all
select cron.alter_job((select jobid from cron.job where jobname = 'auto-chase-daily'), active := false);   -- the job does not fire (also stops stage sync and auto-decide)
-- back on:
-- select cron.alter_job((select jobid from cron.job where jobname = 'auto-chase-daily'), active := true);

-- 7. ROLLBACK to the previous auto-chase function and the once-a-day schedule. THE ORDER MATTERS: the old function ignores mode = 'off' and emails every trip with reminders enabled.
--    7a. stop the job, so nothing fires while you work:
select cron.alter_job((select jobid from cron.job where jobname = 'auto-chase-daily'), active := false);
--    7b. new trips stop getting reminders by default:
alter table public.trips alter column chase_settings drop default;
--    7c. switch reminders off on the trips created since step 5 (put that time in place of the example, then run). Organisers can switch them on again.
--        update public.trips set chase_settings = chase_settings || '{"enabled": false}'::jsonb where created_at >= '<default_switched_on_at>' and chase_settings ->> 'enabled' = 'true';
--    7d. put the once-a-day schedule (09:00 UTC) back FIRST, while the job is still off:
select cron.alter_job((select jobid from cron.job where jobname = 'auto-chase-daily'), schedule := '0 9 * * *');
--    7e. redeploy the previous auto-chase function (outside this file), check it, and only then switch the job back on:
--        select cron.alter_job((select jobid from cron.job where jobname = 'auto-chase-daily'), active := true);
