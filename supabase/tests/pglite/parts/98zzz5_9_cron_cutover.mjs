// ======================================================================================================================================
// CRON CUT-OVER (section 8 of supabase/rehearsal/20261222150000_reminders_cron_cutover.sql) and the reminder card's "queued, but did it run?".
// pg_cron and pg_net are stubbed: the statements run against the two live job commands (from the redacted baseline dump), then the edited jobs
// are executed and what they would have sent is read back. Runs after the health part (admin_health applied, U(9601) is a site admin).
// ======================================================================================================================================
{
  await jwt(null)
  const qa = async (sql, params) => (await db.query(sql, params)).rows
  await db.exec(`
    CREATE SCHEMA IF NOT EXISTS cron;
    CREATE SCHEMA IF NOT EXISTS net;
    CREATE TABLE IF NOT EXISTS cron.job (jobname text primary key, schedule text not null, command text not null);
    ALTER TABLE cron.job ADD COLUMN IF NOT EXISTS jobid bigserial;
    ALTER TABLE cron.job ADD COLUMN IF NOT EXISTS active boolean NOT NULL DEFAULT true;
    CREATE TABLE cron.job_run_details (jobid bigint, status text, return_message text, start_time timestamptz);
    CREATE FUNCTION cron.alter_job(job_id bigint, schedule text DEFAULT NULL, command text DEFAULT NULL, active boolean DEFAULT NULL) RETURNS void LANGUAGE sql AS $$
      UPDATE cron.job j SET schedule = coalesce(alter_job.schedule, j.schedule), command = coalesce(alter_job.command, j.command), active = coalesce(alter_job.active, j.active) WHERE j.jobid = alter_job.job_id $$;
    CREATE TABLE net.sent (n bigserial, url text, headers jsonb, body jsonb, timeout_ms int);
    CREATE TABLE net._http_response (id bigint, status_code int, timed_out boolean, error_msg text, content text, created timestamptz);
    CREATE FUNCTION net.http_post(url text, body jsonb DEFAULT '{}', params jsonb DEFAULT '{}', headers jsonb DEFAULT '{}', timeout_milliseconds int DEFAULT 5000) RETURNS bigint LANGUAGE sql AS $$
      INSERT INTO net.sent (url, headers, body, timeout_ms) VALUES (url, headers, body, timeout_milliseconds) RETURNING n $$;
    CREATE TABLE IF NOT EXISTS public.app_secrets (name text PRIMARY KEY, value text NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
    INSERT INTO public.app_secrets (name, value) VALUES ('auto_chase_cron_secret', 'chase-secret-for-tests') ON CONFLICT (name) DO NOTHING;`)

  const dump = fs.readFileSync(M + '../baseline/20261221000000_baseline_cron.sql', 'utf8')
  const jobs = [...dump.matchAll(/cron\.schedule\('([^']+)', '([^']+)', \$cmd\$([\s\S]*?)\$cmd\$\)/g)]
  eq('cron cut-over: both live job commands are in the dump', jobs.map(j => j[1]).sort(), ['auto-chase-daily', 'refresh-fx-rates-daily'])
  for (const [, name, schedule, command] of jobs) {
    await db.query(`delete from cron.job where jobname = $1`, [name])
    await db.query(`insert into cron.job (jobname, schedule, command) values ($1, $2, $3)`, [name, schedule, command])
  }
  const whole = fs.readFileSync(M + '../rehearsal/20261222150000_reminders_cron_cutover.sql', 'utf8')
  const section = whole.slice(whole.indexOf('-- 8. EXCHANGE RATES'))
  // Sections 8a to 8d, then 8e to 8h one at a time, the job being run by hand where pg_cron would run it.
  const part = (from, to) => section.slice(section.indexOf(`--    ${from}.`), to ? section.indexOf(`--    ${to}.`) : undefined)
  const commands = () => qa(`select jobname, schedule, command from cron.job where jobname in ('auto-chase-daily','refresh-fx-rates-daily') order by jobname collate "C"`)
  const rates = async () => (await commands()).find(j => j.jobname === 'refresh-fx-rates-daily')
  const run = async () => db.exec((await rates()).command)
  await db.exec(section.slice(0, section.indexOf('--    8e.')))
  const before = await commands()
  await db.exec(part('8e', '8f'))
  eq('cron cut-over: the dry run step makes the job run every minute', (await rates()).schedule, '* * * * *')
  await run()
  await db.exec(part('8g', '8h'))
  await run()
  await db.exec(part('8h'))
  const after = await commands()
  eq('cron cut-over: afterwards both jobs are exactly as before the dry run', after, before)
  const secret = async () => (await qa(`select value from app_secrets where name = 'refresh_fx_rates_cron_secret'`))[0]?.value
  const first = await secret()
  ok('cron cut-over: a long random secret was made inside the database', typeof first === 'string' && first.length === 64)
  ok('cron cut-over: the secret is not written into either job', after.every(j => !j.command.includes(first) && !j.command.includes('chase-secret-for-tests')))
  const sent = await qa(`select url, headers, body, timeout_ms from net.sent order by n`)
  eq('cron cut-over: the dry run goes first, then the real run, both with the new secret and the long wait', sent.map(s => [s.url.split('/').pop(), s.body, s.headers['x-cron-secret'] === first, s.timeout_ms]),
    [['refresh-fx-rates', { dry_run: true }, true, 150000], ['refresh-fx-rates', {}, true, 150000]])
  ok('cron cut-over: the job keeps the headers it already had', sent.every(s => s.headers['Content-Type'] === 'application/json' && /^Bearer /.test(s.headers.Authorization)))
  await db.exec(part('8e', '8f'))
  await db.exec(part('8h'))
  eq('cron cut-over: giving up after the dry run step leaves no job dry', await commands(), before)

  await db.exec(section)
  eq('cron cut-over: running it again changes no job', await commands(), after)
  eq('cron cut-over: and keeps the first secret', await secret(), first)

  await db.exec(`truncate net.sent`)
  await db.exec(after[0].command)
  const chase = (await qa(`select headers, timeout_ms from net.sent`))[0]
  eq('cron cut-over: the reminder job still sends its own secret, now waiting long enough', [chase.headers['x-cron-secret'], chase.timeout_ms], ['chase-secret-for-tests', 150000])

  // ---- the reminder card: queued is not the same as run
  const card = async () => { const r = await call(9601, `select admin_health() h`); if (r.e) throw new Error(r.e.message); return r.r.h.checks.find(c => c.key === 'daily_run') }
  const queued = ago => db.query(`insert into cron.job_run_details (jobid, status, start_time) select jobid, 'succeeded', now() - $1::interval from cron.job where jobname = 'auto-chase-daily'`, [ago])
  const ran = ago => db.query(`insert into job_runs(job, started_at, finished_at, ok, counts) values ('auto-chase', now() - $1::interval, now() - $1::interval, true, '{}')`, [ago])
  await db.query(`delete from job_runs`)
  await ran('2 hours'); await queued('2 hours 1 minute')
  eq('reminder card: queued and then finished -> green', (await card()).status, 'green')
  await queued('30 minutes')
  { const c = await card(); eq('reminder card: queued since the last finished run -> amber, says so', [c.status, /did not record a finished run/.test(c.summary), !!c.details.last_queued_at], ['amber', true, true]) }
  await db.query(`delete from cron.job_run_details`)
  await ran('1 hour'); await queued('2 minutes')
  eq('reminder card: a request queued a moment ago is given time to finish', (await card()).status, 'green')
  await db.query(`delete from job_runs`); await ran('30 hours'); await queued('1 hour')
  { const c = await card(); eq('reminder card: nothing finished for over a day while the scheduler "succeeds" -> red', [c.status, /still sending requests/.test(c.summary)], ['red', true]) }

  await db.query(`delete from job_runs`)
  await db.exec(`DROP TABLE cron.job_run_details; DROP FUNCTION cron.alter_job(bigint, text, text, boolean); DROP SCHEMA net CASCADE;
    DELETE FROM cron.job WHERE jobname IN ('auto-chase-daily','refresh-fx-rates-daily'); ALTER TABLE cron.job DROP COLUMN jobid, DROP COLUMN active;`)
}
