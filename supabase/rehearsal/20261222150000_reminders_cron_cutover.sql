-- ALREADY RUN ON LIVE: NEVER AGAIN. The guard below refuses where the cut-over has happened. It looks only at what the cut-over itself leaves in the database (the rates
-- job's secret, step 8a; the default for new trips, step 5) and never at a job. It stops a paste of the whole file; a step run on its own does not pass through it.
begin;
do $already_done$
declare done boolean := false;
begin
  if to_regclass('public.app_secrets') is not null then
    execute $q$ select exists (select 1 from public.app_secrets where name = 'refresh_fx_rates_cron_secret') $q$ into done;
  end if;
  if done or exists (select 1 from information_schema.columns c where c.table_schema = 'public' and c.table_name = 'trips' and c.column_name = 'chase_settings'
                       and c.column_default like '%"enabled": true%') then
    raise exception 'NOT RUN, nothing was changed: the reminders cut-over has already been done on this database. Do not run this file or any of its steps again.';
  end if;
end
$already_done$;

-- CUTOVER STATEMENTS for the reminder engine (W4-B). NOT a migration and never run by a test runner. The coordinator runs these BY HAND, one at a time, LAST, in the order shown,
-- after the migration 20261222150000_reminders.sql is applied and the new functions (email-unsubscribe, auto-chase, payment-notice, receipt-notice) are deployed.
-- Do not paste the whole file: every step is run on its own, and steps 6 and 7 are for trouble only.
-- Only section 8 touches a job's command, and it edits the live text in place (regexp), so the project key stays where it is: it is never read, printed
-- or copied into the repo.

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

-- 8. EXCHANGE RATES AND TIMEOUTS. Independent of steps 1-7; run it after the new refresh-fx-rates and auto-chase functions are deployed.
--    Why: the rates job sends only the public anon key and the function refuses it, so no rate has been stored since 6 July 2026 (pg_cron still says
--    "succeeded": it only queues the request). Both jobs also use pg_net's 5 second default timeout.
--    8a. The job's secret, generated inside the database. It is never printed and there is nothing to copy. Running it again keeps the first value.
insert into public.app_secrets (name, value)
values ('refresh_fx_rates_cron_secret', replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''))
on conflict (name) do nothing;
--    8b. The rates job sends that secret and waits long enough. Does nothing if the job already does (safe to run twice).
select cron.alter_job(jobid, command := regexp_replace(regexp_replace(command,
    'headers\s*:=\s*', 'headers := jsonb_build_object(''x-cron-secret'', (SELECT value FROM public.app_secrets WHERE name = ''refresh_fx_rates_cron_secret'')) || '),
    'body\s*:=\s*', 'timeout_milliseconds := 150000, body := '))
  from cron.job where jobname = 'refresh-fx-rates-daily' and command !~ 'x-cron-secret' and command !~ 'timeout_milliseconds';
--    8c. The reminder job waits long enough too (it already sends its secret).
select cron.alter_job(jobid, command := regexp_replace(command, 'body\s*:=\s*', 'timeout_milliseconds := 150000, body := '))
  from cron.job where jobname = 'auto-chase-daily' and command !~ 'timeout_milliseconds';
--    8d. Check. Booleans only: never select the command itself, it holds a key. Expected: both rows true, true.
select jobname, schedule, active, command ~ 'x-cron-secret' as sends_secret, command ~ 'timeout_milliseconds := 150000' as long_timeout
  from cron.job where jobname in ('auto-chase-daily', 'refresh-fx-rates-daily') order by jobname;
--    8e. A dry run through the job's own request (writes nothing). Refuses to run anything if it cannot make it a dry run.
do $$
declare c text; d text;
begin
  select command into c from cron.job where jobname = 'refresh-fx-rates-daily';
  d := replace(c, 'body := ''{}''::jsonb', 'body := ''{"dry_run": true}''::jsonb');
  if d is null or d = c then raise exception 'could not turn the job command into a dry run; nothing was sent'; end if;
  execute d;
end $$;
--    8f. About a minute later. Expected: status_code 200 and "dryRun":true with the number it would change. 401 = the secret or the deploy is wrong.
select id, status_code, timed_out, error_msg, left(content, 600) as answer, created from net._http_response order by created desc limit 3;
--    8g. Only if 8f looked right: one real run now (do not wait for 16:30 UTC), then check that a rate was stored today (and read the answer as in 8f).
do $$
declare c text;
begin
  select command into c from cron.job where jobname = 'refresh-fx-rates-daily';
  if c is null or c !~ 'x-cron-secret' then raise exception 'the job does not send the secret; nothing was sent'; end if;
  execute c;
end $$;
select max(fetched_at) as last_rate_stored, count(*) filter (where fetched_at > now() - interval '10 minutes') as stored_just_now from public.fx_rates;
--    Rollback: none needed. The old function ignores the extra header. To undo anyway, cron.alter_job with the two added pieces removed by regexp_replace.
