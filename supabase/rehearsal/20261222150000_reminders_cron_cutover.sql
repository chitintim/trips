-- CUTOVER STATEMENTS for the reminder engine (W4-B). NOT a migration and never run by a test runner. The coordinator runs these BY HAND, one at a time, LAST, in the order shown,
-- after the migration 20261222150000_reminders.sql is applied and the new functions (email-unsubscribe, auto-chase, payment-notice, receipt-notice) are deployed.
-- Nothing here touches the job's command, so the project key stays where it is (never copy it into the repo).

-- 1. See the job as it is now (expected: one row, jobname auto-chase-daily, schedule '0 9 * * *', active). The name is now historic: the job runs hourly from step 2.
select jobid, jobname, schedule, active from cron.job where jobname = 'auto-chase-daily';

-- 2. Run the engine every hour. The new auto-chase function reads reminder_engine_config.mode; it starts as 'dry_run', so this sends NOTHING and only fills reminder_run_log.plan.
select cron.alter_job((select jobid from cron.job where jobname = 'auto-chase-daily'), schedule := '0 * * * *');

-- 3. After about 24 hours, read what it WOULD have sent (user ids, trip ids, kinds, subjects; no addresses) and check it looks right:
select run_at, mode, ok, counts, error from public.reminder_run_log order by run_at desc limit 30;
select run_at, jsonb_pretty(plan) from public.reminder_run_log where plan is not null order by run_at desc limit 5;

-- 4. GO LIVE (only after step 3 looked right). One statement:
update public.reminder_engine_config set mode = 'live', updated_at = now();

-- 5. KILL SWITCH (use at the first sign of wrong emails). Either of these, the first is quicker to undo and keeps the schedule:
update public.reminder_engine_config set mode = 'off', updated_at = now();                       -- the engine does nothing at all
select cron.alter_job((select jobid from cron.job where jobname = 'auto-chase-daily'), active := false);   -- the job does not fire (also stops stage sync and auto-decide)
-- back on:
-- select cron.alter_job((select jobid from cron.job where jobname = 'auto-chase-daily'), active := true);

-- 6. ROLLBACK to the old once-a-day schedule (09:00 UTC). Redeploy the previous auto-chase function first, or set mode = 'off' while you do.
select cron.alter_job((select jobid from cron.job where jobname = 'auto-chase-daily'), schedule := '0 9 * * *');
