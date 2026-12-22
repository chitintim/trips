// ======================================================================================================================================
// ADMIN HEALTH (20261222100000): job_runs, admin_health() (admin only), health_ping() (anon, leaks nothing).
// Runs in live apply order, before 98zzz6_combined_grants.mjs (which allows health_ping, the one later function open to anon).
// Stubs are created inside the part with IF NOT EXISTS (client_errors, fx_rates, ai_usage may not be in the shared base).
// ======================================================================================================================================
{
  const MIGF = M + '20261222100000_admin_health.sql'
  const q1f = async (sql, params) => (await db.query(sql, params)).rows[0]
  const qaf = async (sql, params) => (await db.query(sql, params)).rows
  const UAD = U(9601), UMEM = U(9602)
  await jwt(null)
  await db.exec(`
    CREATE TABLE IF NOT EXISTS client_errors (id uuid DEFAULT gen_random_uuid() PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now(), message text NOT NULL, stack text, context text, url text, user_id uuid, user_agent text, app_version text);
    CREATE TABLE IF NOT EXISTS fx_rates (id uuid DEFAULT gen_random_uuid() PRIMARY KEY, rate_date date NOT NULL, from_currency text NOT NULL, to_currency text NOT NULL, rate numeric NOT NULL, source text DEFAULT 'frankfurter', fetched_at timestamptz DEFAULT now());
    CREATE TABLE IF NOT EXISTS ai_usage (id uuid DEFAULT gen_random_uuid() PRIMARY KEY, user_id uuid, trip_id uuid, function_name text NOT NULL, model text NOT NULL, input_tokens integer, output_tokens integer, cache_read_tokens integer, cache_write_tokens integer, estimated_cost_usd numeric, created_at timestamptz NOT NULL DEFAULT now());
    ALTER TABLE trip_participants ADD COLUMN IF NOT EXISTS waitlist_offer_expires_at timestamptz;`)
  await db.query(`insert into users(id, full_name, first_name, email, role) values ($1,'Health Admin','Hana','h-admin@invalid.example','admin'), ($2,'Health Member','Mo','h-member@invalid.example','member') on conflict (id) do update set role = excluded.role`, [UAD, UMEM])
  await db.query(`delete from users where false`)

  // ---- guard block refuses a missing dependency, leaving nothing behind
  { let msg = null
    await db.exec('ALTER TABLE ai_budget_config RENAME TO ai_budget_config_x')
    try { await db.exec(fs.readFileSync(MIGF, 'utf8')) } catch (e) { msg = e.message }
    await db.exec('ALTER TABLE ai_budget_config_x RENAME TO ai_budget_config')
    ok('guard: AI budget tables missing -> clear failure', !!msg && msg.includes('AI budget tables are missing'), msg)
    eq('guard: nothing was created by the failed apply', (await qaf(`select relname from pg_class where relnamespace='public'::regnamespace and relname = 'job_runs'`)).length, 0) }
  { let msg = null
    await db.exec(`CREATE TABLE job_runs (x int)`)
    try { await db.exec(fs.readFileSync(MIGF, 'utf8')) } catch (e) { msg = e.message }
    await db.exec('DROP TABLE job_runs')
    ok('guard: a job_runs of another shape -> clear failure', !!msg && msg.includes('different shape'), msg) }

  // ---- apply twice (idempotent)
  await applyFile(MIGF, 'MIGF')
  await applyFile(MIGF, 'MIGF re-apply')

  // ---- structure and grants
  eq('job_runs: RLS on, no policy, no client privilege, service role has it', await qaf(`select relrowsecurity rls, (select count(*)::int from pg_policies p where p.tablename='job_runs') pol, has_table_privilege('anon','job_runs','SELECT') a, has_table_privilege('authenticated','job_runs','SELECT') s, has_table_privilege('authenticated','job_runs','INSERT') i, has_table_privilege('service_role','job_runs','INSERT') v from pg_class where relname='job_runs' and relnamespace='public'::regnamespace`),
    [{ rls: true, pol: 0, a: false, s: false, i: false, v: true }])
  const priv = async f => { const r = await q1f(`select has_function_privilege('anon', $1, 'EXECUTE') a, has_function_privilege('authenticated', $1, 'EXECUTE') s, has_function_privilege('service_role', $1, 'EXECUTE') v, exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x where p.oid = $1::regprocedure and x.grantee = 0 and x.privilege_type = 'EXECUTE') pub`, [f]); return [r.a, r.s, r.v, r.pub] }
  eq('grants: admin_health = signed-in + service role, not anon, not PUBLIC', await priv('public.admin_health()'), [false, true, true, false])
  eq('grants: health_ping = everyone (the one addition to the anon list), not PUBLIC', await priv('public.health_ping()'), [true, true, true, false])
  eq('grants: the helpers are not callable through the API (anon, signed-in, PUBLIC)', [await priv('public._health_ago(timestamptz)'), await priv('public._health_check(text,text,text,text,text,jsonb)')].map(x => [x[0], x[1], x[3]]), [[false, false, false], [false, false, false]])

  // ---- who may ask
  await fails('admin_health: a member is refused', 1, `select admin_health()`, [], { hint: 'forbidden' })
  { const m = await call(9602, `select admin_health() h`); ok('admin_health: an ordinary signed-in person is refused (42501 forbidden)', m.e?.code === '42501' && m.e.hint === 'forbidden', m.e?.message) }
  { const a = await call('anon', `select admin_health() h`); ok('admin_health: anon is refused', !!a.e && a.e.code === '42501', a.e?.message) }
  { const n = await call(null, `select admin_health() h`); ok('admin_health: no signed-in person at all is refused', !!n.e && n.e.hint === 'forbidden', n.e?.message) }
  const H = async () => { const r = await call(9601, `select admin_health() h`); if (r.e) throw new Error('admin_health failed: ' + r.e.message); return r.r.h }
  const C = (h, key) => h.checks.find(c => c.key === key)
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [U(10)])   // only a site admin may change users.role
  await db.query(`update users set role = 'admin' where id = $1`, [UAD])
  await db.query(`select set_config('request.jwt.claim.sub', '', false)`)
  // the stub users table has the id as a uuid; admin id U(9601) is used by the call above through number 9601 -> U(9601)
  let h = await H()
  eq('admin_health: eight checks, in order', h.checks.map(c => c.key), ['daily_run', 'client_errors', 'emails', 'fx', 'ai_spend', 'stuck', 'money', 'surface'])
  ok('admin_health: every check has a status, plain summary and a what-to-do line', h.checks.every(c => ['green', 'amber', 'red'].includes(c.status) && c.summary.length > 5 && c.todo.length > 5 && c.title.length > 2), h.checks.map(c => c.key + ':' + c.status))
  ok('admin_health: overall is the worst check', h.overall === (h.checks.some(c => c.status === 'red') ? 'red' : h.checks.some(c => c.status === 'amber') ? 'amber' : 'green'))

  // ---- the daily run
  eq('daily run: nothing recorded yet -> amber, not red', C(h, 'daily_run').status, 'amber')
  const run = (job, ago, okv, counts, err) => db.query(`insert into job_runs(job, started_at, finished_at, ok, counts, error) values ($1, now() - $2::interval - interval '5 seconds', now() - $2::interval, $3, $4::jsonb, $5)`, [job, ago, okv, JSON.stringify(counts), err ?? null])
  await run('auto-chase', '2 hours', true, { scanned_trips: 3, emails_sent: 4, email_channel_available: true })
  h = await H()
  eq('daily run: good run 2 hours ago -> green, says what it sent', [C(h, 'daily_run').status, /2 hours ago/.test(C(h, 'daily_run').summary), /sent 4 emails/.test(C(h, 'daily_run').summary)], ['green', true, true])
  await db.query(`delete from job_runs`)
  await run('auto-chase', '30 hours', true, { emails_sent: 1 })
  h = await H()
  eq('daily run: last good run 30 hours ago -> red', C(h, 'daily_run').status, 'red')
  await run('auto-chase', '1 hour', false, {}, 'boom')
  h = await H()
  eq('daily run: the newest run failed and nothing good for 30 hours -> red, error carried', [C(h, 'daily_run').status, C(h, 'daily_run').details.last_error], ['red', 'boom'])
  await db.query(`delete from job_runs`)
  await run('auto-chase', '3 hours', true, { emails_sent: 0, email_channel_available: false })
  h = await H()
  eq('emails: the run could not send at all -> red', C(h, 'emails').status, 'red')
  await db.query(`delete from job_runs`)

  // ---- health_ping: anyone may call it; it reveals a time and nothing else
  { const p0 = await call('anon', `select health_ping() p`)
    eq('health_ping: anon, nothing recorded -> {ok: true, last_auto_chase_ok_at: null}', p0.r?.p, { ok: true, last_auto_chase_ok_at: null })
    await run('auto-chase', '1 hour', true, { emails_sent: 9, secret_looking_field: 'x' })
    await run('auto-chase', '10 minutes', false, {}, 'later failure')
    const p1 = await call('anon', `select health_ping() p`)
    eq('health_ping: only two keys, whatever is in the run', Object.keys(p1.r.p).sort(), ['last_auto_chase_ok_at', 'ok'])
    ok('health_ping: the time is the last GOOD run (a later failure does not move it)', p1.r.p.last_auto_chase_ok_at !== null && Date.now() - new Date(p1.r.p.last_auto_chase_ok_at).getTime() > 50 * 60 * 1000 && Date.now() - new Date(p1.r.p.last_auto_chase_ok_at).getTime() < 70 * 60 * 1000, p1.r.p)
    const direct = await call('anon', `select count(*)::int n from job_runs`)
    ok('anon cannot read job_runs directly', !!direct.e && direct.e.code === '42501', direct.e?.message)
    const ins = await call(9602, `insert into job_runs(job, ok) values ('x', true)`)
    ok('a signed-in person cannot write job_runs', !!ins.e && ins.e.code === '42501', ins.e?.message) }
  await db.query(`delete from job_runs`)

  // ---- client errors, grouped, no people or addresses in the answer
  await db.query(`delete from client_errors`)
  await db.query(`insert into client_errors(message, app_version, url, user_id) select 'Cannot read x', 'v1', 'https://secret.example/page?token=abc', $1 from generate_series(1, 3)`, [UMEM])
  await db.query(`insert into client_errors(message, app_version) values ('Other thing', 'v2'), ('Cannot read x', 'v2'), ('Old thing', 'v1')`)
  await db.query(`update client_errors set created_at = now() - interval '3 days' where message = 'Old thing'`)
  h = await H()
  { const c = C(h, 'client_errors')
    eq('client errors: grouped by message, newest 24 hours only, most common first', c.details.by_message.map(g => [g.message, g.count, g.versions]), [['Cannot read x', 4, ['v1', 'v2']], ['Other thing', 1, ['v2']]])
    eq('client errors: a handful -> amber', [c.status, c.details.total_24h], ['amber', 5])
    ok('client errors: no page address, token or person id in the answer', !JSON.stringify(h).includes('secret.example') && !JSON.stringify(h).includes(UMEM)) }
  await db.query(`insert into client_errors(message, app_version) select 'Flood', 'v3' from generate_series(1, 12)`)
  h = await H()
  eq('client errors: one message 10+ times -> red', C(h, 'client_errors').status, 'red')
  await db.query(`delete from client_errors`)
  h = await H()
  eq('client errors: none -> green', C(h, 'client_errors').status, 'green')

  // ---- exchange rates
  await db.query(`delete from fx_rates`)
  eq('fx: no rates at all -> red', C(await H(), 'fx').status, 'red')
  await db.query(`insert into fx_rates(rate_date, from_currency, to_currency, rate, fetched_at) values (current_date, 'EUR', 'GBP', 0.85, now() - interval '1 day')`)
  eq('fx: refreshed yesterday -> green', C(await H(), 'fx').status, 'green')
  await db.query(`update fx_rates set fetched_at = now() - interval '4 days 12 hours'`)
  eq('fx: four and a half days old -> amber', C(await H(), 'fx').status, 'amber')
  await db.query(`update fx_rates set fetched_at = now() - interval '6 days'`)
  eq('fx: six days old -> red', C(await H(), 'fx').status, 'red')
  await run('refresh-fx-rates', '1 hour', true, { expensesUpdated: 0 })
  eq('fx: a job that ran well does not make old stored rates look fresh', C(await H(), 'fx').status, 'red')
  await db.query(`delete from job_runs where job = 'refresh-fx-rates'`)

  // ---- spend against the caps (UTC day)
  await db.query(`delete from ai_usage`)
  await db.query(`update ai_budget_config set daily_usd = 10, monthly_usd = 100 where scope = 'site'`)
  eq('spend: nothing spent -> green', C(await H(), 'ai_spend').status, 'green')
  await db.query(`insert into ai_usage(function_name, model, estimated_cost_usd, created_at) values ('trip-chat', 'm', 8, date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' + interval '1 second')`)
  { const c = C(await H(), 'ai_spend'); eq('spend: 80% of the day cap -> amber with the figures', [c.status, c.details.today_usd, c.details.daily_cap_usd], ['amber', 8, 10]) }
  await db.query(`insert into ai_usage(function_name, model, estimated_cost_usd, created_at) values ('trip-chat', 'm', 3, date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' + interval '2 seconds')`)
  eq('spend: over the day cap -> red', C(await H(), 'ai_spend').status, 'red')
  await db.query(`delete from ai_usage`)
  await db.query(`update ai_budget_config set daily_usd = NULL, monthly_usd = NULL where scope = 'site'`)
  eq('spend: no site cap at all -> amber, tells you how to set one', [C(await H(), 'ai_spend').status, /UPDATE ai_budget_config/.test(C(await H(), 'ai_spend').todo)], ['amber', true])
  await db.query(`update ai_budget_config set daily_usd = 15, monthly_usd = 150 where scope = 'site'`)

  // ---- stuck items
  // earlier parts share this database and leave their own old receipts and expired offers behind: clear them so this card starts from nothing
  await db.query(`update expenses set claims_closed_at = now() where claims_sent_at is not null and claims_closed_at is null and claim_deadline < now()`)
  await db.query(`update trip_participants set waitlist_offer_expires_at = null where waitlist_offer_expires_at < now()`)
  eq('stuck: nothing -> green', C(await H(), 'stuck').status, 'green')
  await db.query(`insert into ai_budget_reservations(user_id, feature, estimate_usd, status, created_at) values ($1, 'trip_chat', 0.1, 'reserved', now() - interval '20 minutes'), ($1, 'trip_chat', 0.1, 'reserved', now())`, [UMEM])
  { const c = C(await H(), 'stuck'); eq('stuck: one hold older than 15 minutes counted, the fresh one is not', [c.status, c.details.spend_reservations_open, c.details.open_reservations_now], ['amber', 1, 2]) }
  await db.query(`delete from ai_budget_reservations`)
  { const TS = '10000000-0000-0000-0000-000000960001'
    await db.query(`insert into trips(id, name, created_by, start_date, end_date, location) values ($1, 'Health trip', $2, '2027-01-10', '2027-01-12', 'nowhere') on conflict do nothing`, [TS, UAD])
    await db.query(`insert into chat_actions(trip_id, user_id, turn_id, kind, params, preview, basis, requires, status, started_at) values ($1, $2, gen_random_uuid(), 'add_expense', '{}', '{}', '{}', 'tap', 'executing', now() - interval '30 minutes')`, [TS, UAD])
    eq('stuck: an assistant action "executing" for 30 minutes is counted', C(await H(), 'stuck').details.assistant_actions_stuck, 1)
    await db.query(`delete from chat_actions where trip_id = $1`, [TS])
    await db.query(`insert into expenses(trip_id, paid_by, amount, description, claims_sent_at, claim_deadline) values ($1, $2, 12, 'Open receipt', now() - interval '6 days', now() - interval '4 days')`, [TS, UAD])
    eq('stuck: a receipt still open four days after its deadline is counted', C(await H(), 'stuck').details.receipts_open_past_deadline, 1)
    await db.query(`delete from expenses where trip_id = $1`, [TS])

    // ---- money: counts only
    const ex = async (amount, splits) => { const id = (await db.query(`insert into expenses(trip_id, paid_by, amount, description) values ($1, $2, $3, 'h') returning id`, [TS, UAD, amount])).rows[0].id
      for (const [i, s] of splits.entries()) await db.query(`insert into expense_splits(expense_id, user_id, amount) values ($1, $2, $3)`, [id, U(9601 + i), s]); return id }
    const mc = async () => { const d = C(await H(), 'money').details; return { r: d.splits_off_by_rounding ?? 0, n: d.splits_do_not_add_up ?? 0, z: d.no_splits_or_lines ?? 0, st: C(await H(), 'money').status } }
    const m0 = await mc()
    await ex(10, [5, 5])
    eq('money: an expense that adds up changes no count', await mc(), m0)
    await ex(10, [5, 4.99])
    { const m1 = await mc(); eq('money: a penny off is counted as rounding only', [m1.r - m0.r, m1.n - m0.n, m1.z - m0.z], [1, 0, 0]) }
    await ex(10, [5, 4])
    { const m2 = await mc(); eq('money: a pound short is counted, and turns the check red', [m2.n - m0.n, m2.st], [1, 'red']) }
    await db.query(`delete from expenses where trip_id = $1`, [TS])
    await ex(10, [])
    { const m3 = await mc(); eq('money: nobody sharing is counted', [m3.z - m0.z, m3.n - m0.n], [1, 0]) }
    await db.query(`delete from expenses where trip_id = $1`, [TS])
    eq('money: after clean-up the counts are back', await mc(), m0) }

  // ---- database doors
  { const base = C(await H(), 'surface').details
    await db.exec(`CREATE FUNCTION h_probe_open() RETURNS int LANGUAGE sql AS $$ select 1 $$; GRANT EXECUTE ON FUNCTION h_probe_open() TO PUBLIC;`)
    const after = C(await H(), 'surface')
    eq('doors: a function opened to everyone is counted and turns the check red', [after.details.functions_open_to_everyone - base.functions_open_to_everyone, after.status], [1, 'red'])
    ok('doors: health_ping itself is NOT counted as drift', !/health_ping/.test(JSON.stringify(after)))
    await db.exec(`DROP FUNCTION h_probe_open()`) }

  // ---- no personal data in the whole answer
  { const txt = JSON.stringify(await H())
    ok('no email address anywhere in the answer', !/@/.test(txt.replace(/"todo":"[^"]*"/g, '')) , txt.match(/[^"]{0,30}@[^"]{0,30}/)?.[0]) }
}
