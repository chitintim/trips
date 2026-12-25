// ======================================================================================================================================
// EDGE SECURITY AND AI SPEND (20261221100000): consume_rate_limit ignores caller numbers, rate_limit_config, ai_budget_config, ai_budget_reserve / settle, no per-call DELETE in the two public-link counters.
// Honest limit: pglite has ONE connection, so "parallel" requests here are queued one after another; what is proven is that the count of successes under 10 simultaneous calls is exact and that the lock is in the function.
// The old (tamperable) consume_rate_limit and the two old counters are installed first, exactly as the live bodies, so the migration is applied OVER the live state.
// ======================================================================================================================================
{
  const MIGC = M + '20261221100000_ai_budget.sql'
  const TA = '10000000-0000-0000-0000-0000000000ab'   // U1 organiser, U2 + U3 participants
  const insertedUsage = []
  const OLD_CONSUME = `
    CREATE OR REPLACE FUNCTION public.consume_rate_limit(p_feature text, p_capacity integer, p_refill_per_day integer) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
    DECLARE v_user_id uuid := auth.uid(); v_now timestamptz := now(); v_row public.rate_limits%ROWTYPE; v_elapsed_days double precision; v_refilled_tokens numeric;
    BEGIN
      IF v_user_id IS NULL THEN RAISE EXCEPTION 'consume_rate_limit requires an authenticated user'; END IF;
      INSERT INTO public.rate_limits (user_id, feature, tokens, last_refill) VALUES (v_user_id, p_feature, p_capacity, v_now) ON CONFLICT (user_id, feature) DO NOTHING;
      SELECT * INTO v_row FROM public.rate_limits WHERE user_id = v_user_id AND feature = p_feature FOR UPDATE;
      v_elapsed_days := GREATEST(EXTRACT(EPOCH FROM (v_now - v_row.last_refill)) / 86400.0, 0);
      v_refilled_tokens := LEAST(p_capacity, v_row.tokens + v_elapsed_days * p_refill_per_day);
      IF v_refilled_tokens < 1 THEN UPDATE public.rate_limits SET tokens = v_refilled_tokens, last_refill = v_now WHERE user_id = v_user_id AND feature = p_feature; RETURN false; END IF;
      UPDATE public.rate_limits SET tokens = v_refilled_tokens - 1, last_refill = v_now WHERE user_id = v_user_id AND feature = p_feature;
      RETURN true;
    END; $$;`
  const OLD_HIT = tbl => `
    CREATE TABLE IF NOT EXISTS public.${tbl}_rate_limits (key text primary key, window_start timestamptz not null, hits integer not null);
    CREATE OR REPLACE FUNCTION public.${tbl}_rate_hit(p_key text, p_limit integer, p_window_seconds integer) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
    DECLARE v_hits integer;
    BEGIN
      IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'service role only' USING ERRCODE = '42501'; END IF;
      DELETE FROM public.${tbl}_rate_limits WHERE window_start < now() - interval '1 day';
      INSERT INTO public.${tbl}_rate_limits AS r (key, window_start, hits) VALUES (p_key, now(), 1)
      ON CONFLICT (key) DO UPDATE SET hits = CASE WHEN r.window_start < now() - make_interval(secs => p_window_seconds) THEN 1 ELSE r.hits + 1 END, window_start = CASE WHEN r.window_start < now() - make_interval(secs => p_window_seconds) THEN now() ELSE r.window_start END
      RETURNING hits INTO v_hits;
      RETURN v_hits <= p_limit;
    END $$;`
  await db.exec(OLD_CONSUME)
  await db.exec(OLD_HIT('payment_confirm') + OLD_HIT('receipt_claim'))
  await db.query(`insert into trips(id,name,created_by, location) values ($1,'Budget trip',$2, 'nowhere')`, [TA, U(1)])
  await db.query(`insert into trip_participants(trip_id,user_id,role,active) values ($1,$2,'organizer',true),($1,$3,'participant',true),($1,$4,'participant',true)`, [TA, U(1), U(2), U(3)])

  // ---- BEFORE: the hole is real (this is what the finding says), on the live-shaped old function
  const tokens = async (u, f) => (await q1(`select tokens::float t from rate_limits where user_id=$1 and feature=$2`, [U(u), f]))?.t
  await call(2, `select consume_rate_limit('parse_receipt', 100000, 2000000000) r`)
  ok('BEFORE: an old-style tamper call fills the bucket far above 20', (await tokens(2, 'parse_receipt')) > 1000)

  // ---- pre-flight fails loudly on the wrong state
  const bad = async (label, setup, want, undo) => {
    await db.exec(setup)
    let msg = null
    try { await db.exec(fs.readFileSync(MIGC, 'utf8')) } catch (e) { msg = e.message }
    await db.exec(undo)
    ok(label, !!msg && msg.includes(want), msg)
  }
  await bad('pre-flight: rate_limits.tokens missing -> clear failure', 'ALTER TABLE rate_limits RENAME COLUMN tokens TO tokens_x', 'rate_limits.tokens', 'ALTER TABLE rate_limits RENAME COLUMN tokens_x TO tokens')
  await bad('pre-flight: ai_usage.estimated_cost_usd missing -> clear failure', 'ALTER TABLE ai_usage RENAME COLUMN estimated_cost_usd TO cost_x', 'ai_usage.estimated_cost_usd', 'ALTER TABLE ai_usage RENAME COLUMN cost_x TO estimated_cost_usd')
  await bad('pre-flight: is_trip_organizer missing -> clear failure', 'ALTER FUNCTION is_trip_organizer(uuid, uuid) RENAME TO is_trip_organizer_x', 'is_trip_organizer(uuid, uuid) is missing', 'ALTER FUNCTION is_trip_organizer_x(uuid, uuid) RENAME TO is_trip_organizer')
  await bad('pre-flight: a different rate_limit_config already there -> clear failure', 'CREATE TABLE rate_limit_config (x int)', 'rate_limit_config already exists with a different shape', 'DROP TABLE rate_limit_config')
  await bad('pre-flight: a different ai_budget_config already there -> clear failure', 'CREATE TABLE ai_budget_config (x int)', 'ai_budget_config already exists with a different shape', 'DROP TABLE ai_budget_config')
  await bad('pre-flight: a different ai_budget_reservations already there -> clear failure', 'CREATE TABLE ai_budget_reservations (x int)', 'ai_budget_reservations already exists with a different shape', 'DROP TABLE ai_budget_reservations')
  eq('pre-flight failures left nothing behind', (await qa(`select relname from pg_class where relnamespace='public'::regnamespace and relname in ('rate_limit_config','ai_budget_config','ai_budget_reservations')`)).length, 0)

  // ---- apply, twice (idempotent), after tuning a cap (a re-run never overwrites it)
  await applyFile(MIGC, 'MIGC')
  await db.query(`update ai_budget_config set daily_usd = 99 where scope = 'site'`)
  await db.query(`update rate_limit_config set capacity = 21 where feature = 'ingest'`)
  await applyFile(MIGC, 'MIGC re-apply')
  eq('re-apply keeps a tuned cap and a tuned bucket size', [(await q1(`select daily_usd::float d from ai_budget_config where scope='site'`)).d, (await q1(`select capacity c from rate_limit_config where feature='ingest'`)).c], [99, 21])
  await db.query(`update ai_budget_config set daily_usd = 15 where scope = 'site'`)
  await db.query(`update rate_limit_config set capacity = 10 where feature = 'ingest'`)

  // ---- seeds and structure
  eq('seed: rate_limit_config = the values the functions used until now', await qa(`select feature, capacity, refill_per_day r, bucket from rate_limit_config order by feature collate "C"`),
    [['ingest', 10, 10, null], ['nudge_draft', 20, 20, null], ['parse_receipt', 20, 20, null], ['payment_notice', 60, 60, null], ['receipt_notice', 60, 60, null], ['reorganize', 5, 5, null], ['trip_chat', 30, 30, null], ['trip_chat_org', 40, 40, 'trip_chat']]
      .map(([feature, capacity, r, bucket]) => ({ feature, capacity, r, bucket })))
  eq('seed: ai_budget_config = the plan caps', await qa(`select scope, daily_usd::float d, monthly_usd::float m from ai_budget_config order by scope collate "C"`),
    [['feature:ingest', 0.5, null], ['feature:nudge_draft', 0.2, null], ['feature:parse_receipt', 1, null], ['feature:reorganize', 1, null], ['site', 15, 150], ['user:organizer', 3, null], ['user:participant', 1.5, null]].map(([scope, d, m]) => ({ scope, d, m })))
  eq('structure: RLS on, NO policy, no client privilege on the three tables; the service role has it', await qa(`select relname, relrowsecurity rls, (select count(*)::int from pg_policies p where p.tablename=c.relname) pol, has_table_privilege('anon', c.oid,'SELECT') a, has_table_privilege('authenticated', c.oid,'SELECT') s,
      has_table_privilege('authenticated', c.oid,'UPDATE') u, has_table_privilege('service_role', c.oid,'SELECT') sv from pg_class c where relnamespace='public'::regnamespace and relname in ('rate_limit_config','ai_budget_config','ai_budget_reservations') order by 1`),
    ['ai_budget_config', 'ai_budget_reservations', 'rate_limit_config'].map(relname => ({ relname, rls: true, pol: 0, a: false, s: false, u: false, sv: true })))
  eq('clients cannot read or write the config tables (42501)', [(await call(2, `select * from rate_limit_config`)).e?.code, (await call(2, `update ai_budget_config set daily_usd = 1000000`)).e?.code, (await call(2, `select * from ai_budget_reservations`)).e?.code], ['42501', '42501', '42501'])
  const fnPriv = async f => { const r = await q1(`select has_function_privilege('anon', $1, 'EXECUTE') a, has_function_privilege('authenticated', $1, 'EXECUTE') s, has_function_privilege('service_role', $1, 'EXECUTE') v`, [f]); return [r.a, r.s, r.v] }
  eq('privileges: consume_rate_limit = authenticated + service role, never anon; the budget RPCs = service role only', [
    await fnPriv('consume_rate_limit(text,integer,integer)'), await fnPriv('ai_budget_reserve(uuid,uuid,text,numeric,boolean)'), await fnPriv('ai_budget_settle(uuid,numeric,integer,integer)'), await fnPriv('ai_budget_expire_stale()'),
  ], [[false, true, true], [false, false, true], [false, false, true], [false, false, true]])
  eq('ai_usage is unchanged (no new column)', (await qa(`select column_name from information_schema.columns where table_name='ai_usage' order by ordinal_position`)).map(r => r.column_name).join(','),
    'id,user_id,trip_id,function_name,model,input_tokens,output_tokens,cache_read_tokens,cache_write_tokens,estimated_cost_usd,created_at')

  // ---- consume_rate_limit: the caller's numbers are ignored
  await db.query(`update rate_limits set tokens = 999999 where user_id=$1 and feature='parse_receipt'`, [U(2)])   // a bucket someone inflated before the fix
  const c1 = await call(2, `select consume_rate_limit('parse_receipt', 1000000, 2000000000) r`)
  eq('a tamper call (capacity 1e6, refill 2e9) is served at the configured size: true, and the bucket is pulled down to 19', [c1.r?.r, await tokens(2, 'parse_receipt')], [true, 19])
  let served = 0
  for (let i = 0; i < 25; i++) if ((await call(2, `select consume_rate_limit('parse_receipt', 1000000, 2000000000) r`)).r?.r) served++
  eq('only 19 more calls are served however big the numbers are (20 a day in all)', served, 19)
  eq('and a call with the honest old numbers is refused too', (await call(2, `select consume_rate_limit('parse_receipt', 20, 20) r`)).r?.r, false)
  eq('unknown feature raises (22023)', (await call(2, `select consume_rate_limit('made_up', 5, 5) r`)).e?.code, '22023')
  eq('no sign-in: raises', ((await call('anon', `select consume_rate_limit('ingest', 10, 10) r`)).e?.code), '42501')
  eq('a signed-in call with no uid (service role): raises, no bucket made', [(await call('svc', `select consume_rate_limit('ingest', 10, 10) r`)).e?.message?.includes('authenticated user'), (await qa(`select 1 from rate_limits where user_id is null`)).length], [true, 0])
  // the old deployed functions keep working: their numbers are ignored but the features exist; the organiser chat bucket is the participant size until trip-chat is redeployed
  await db.query(`insert into rate_limits(user_id,feature,tokens) values ($1,'trip_chat',39)`, [U(1)])   // a live-shaped existing row (the live max is 39)
  const old1 = await call(1, `select consume_rate_limit('trip_chat', 40, 40) r`)
  eq('old trip-chat (organiser, sends 40): still served; a 39-token row is clamped to the configured 30 then spent -> 29', [old1.r?.r, await tokens(1, 'trip_chat')], [true, 29])
  eq('new trip-chat organiser feature trip_chat_org uses the SAME bucket row (no new row), capacity 40', await (async () => {
    await db.query(`delete from rate_limits where user_id=$1`, [U(3)])
    const r = await call(3, `select consume_rate_limit('trip_chat_org', 1, 1) r`)
    return [r.r?.r, await tokens(3, 'trip_chat'), await tokens(3, 'trip_chat_org') ?? null]
  })(), [true, 39, null])
  eq('every seeded feature works for a signed-in person', await Promise.all(['parse_receipt', 'trip_chat', 'trip_chat_org', 'ingest', 'nudge_draft', 'reorganize', 'payment_notice', 'receipt_notice'].map(async f => (await call(3, `select consume_rate_limit($1, 1, 1) r`, [f])).r?.r)), Array(8).fill(true))
  await db.query(`delete from rate_limits where user_id in ($1,$2,$3)`, [U(1), U(2), U(3)])

  // ---- the budget
  const RES = (u, trip, feature, est, org) => call('svc', `select ai_budget_reserve($1,$2,$3,$4,$5) r`, [u == null ? null : U(u), trip, feature, est, org === undefined ? null : org])
  const code = x => x.e?.message
  const cleanup = async () => { await db.query(`delete from ai_budget_reservations`); if (insertedUsage.length) await db.query(`delete from ai_usage where id = any($1::uuid[])`, [insertedUsage.splice(0)]) }
  const spend = async (u, fn, cost, ago = '0 seconds') => { const r = await q1(`insert into ai_usage(user_id,trip_id,function_name,model,estimated_cost_usd,created_at) values ($1,$2,$3,'claude-sonnet-5-5',$4, now() - $5::interval) returning id`, [u == null ? null : U(u), TA, fn, cost, ago]); insertedUsage.push(r.id); return r.id }
  await cleanup()
  eq('reserve is service role only: a signed-in person and anon get 42501', [(await call(2, `select ai_budget_reserve($1,$2,'trip_chat',0.1,false) r`, [U(2), TA])).e?.code, (await call('anon', `select ai_budget_reserve($1,$2,'trip_chat',0.1,false) r`, [U(2), TA])).e?.code,
    (await call(2, `select ai_budget_settle(gen_random_uuid(),0,0,0) r`)).e?.code], ['42501', '42501', '42501'])
  eq('bad requests: no user, zero / huge estimate, unknown feature -> budget_bad_request', [await RES(null, TA, 'trip_chat', 0.1), await RES(2, TA, 'trip_chat', 0), await RES(2, TA, 'trip_chat', 5), await RES(2, TA, 'made_up', 0.1)].map(code), Array(4).fill('budget_bad_request'))

  // user cap (participant 1.5): a call may START while spend + holds is below the cap (so a person can reach it): 0.6 holds start at 0, 0.6, 1.2; the fourth (1.8 >= 1.5) is refused
  const r1 = await RES(2, TA, 'trip_chat', 0.6, false), r2 = await RES(2, TA, 'trip_chat', 0.6, false)
  ok('participant: two 0.60 reservations fit under 1.50', !!r1.r?.r && !!r2.r?.r)
  const r3 = await RES(2, TA, 'trip_chat', 0.6, false)
  ok('participant: a third 0.60 may still START (1.20 is below the 1.50 cap), so the person can reach their cap', !!r3.r?.r, r3.e?.message)
  eq('participant: a fourth is refused with budget_user (1.80 held has reached the cap)', code(await RES(2, TA, 'trip_chat', 0.6, false)), 'budget_user')
  eq('another person is not affected by that', !!(await RES(3, TA, 'trip_chat', 0.6, false)).r?.r, true)
  await spend(2, 'trip-chat', 0.05)
  eq('settle closes a reservation once (true then false); a stranger id is false', [(await call('svc', `select ai_budget_settle($1,0.05,100,50) r`, [r1.r.r])).r.r, (await call('svc', `select ai_budget_settle($1,0.05,100,50) r`, [r1.r.r])).r.r, (await call('svc', `select ai_budget_settle(gen_random_uuid(),0,0,0) r`)).r.r], [true, false, false])
  eq('settle stores the cost and tokens; status settled', await q1(`select status, settled_usd::float c, input_tokens i, output_tokens o from ai_budget_reservations where id=$1`, [r1.r.r]), { status: 'settled', c: 0.05, i: 100, o: 50 })
  eq('after settling one hold (0.05 real spend + 1.2 held = 1.25, below the cap) a new 0.6 may start, the next may not', [!!(await RES(2, TA, 'trip_chat', 0.6, false)).r?.r, code(await RES(2, TA, 'trip_chat', 0.6, false))], [true, 'budget_user'])
  await cleanup()
  // the same person as an organiser (explicit flag, and looked up on the trip when the flag is NULL)
  eq('organiser cap 3.00: five 0.60 holds fit, the sixth is refused', await (async () => { const out = []; for (let i = 0; i < 6; i++) out.push(code(await RES(1, TA, 'trip_chat', 0.6, true)) ?? 'ok'); return out })(), ['ok', 'ok', 'ok', 'ok', 'ok', 'budget_user'])
  await cleanup()
  eq('organiser looked up on the trip when the flag is NULL (U1 organiser: 5 start; U2 participant: 3 start)', await (async () => {
    const a = [], b = []
    for (let i = 0; i < 6; i++) a.push(code(await RES(1, TA, 'trip_chat', 0.6)) ?? 'ok')
    for (let i = 0; i < 3; i++) b.push(code(await RES(2, TA, 'trip_chat', 0.6)) ?? 'ok')
    return [a.filter(x => x === 'ok').length, b.filter(x => x === 'ok').length]
  })(), [5, 3])
  await cleanup()
  eq('no trip and no flag: treated as a participant (cap 1.50)', await (async () => { const o = []; for (let i = 0; i < 4; i++) o.push(code(await RES(2, null, 'trip_chat', 0.6)) ?? 'ok'); return o })(), ['ok', 'ok', 'ok', 'budget_user'])
  await cleanup()
  // yesterday does not count; a reservation of another feature counts toward the person's total
  await spend(2, 'trip-chat', 1.4, '2 days')
  eq("yesterday's spend does not count toward today", !!(await RES(2, TA, 'trip_chat', 1.4, false)).r?.r, true)
  await cleanup()
  await spend(2, 'trip-chat', 1.0)
  eq("today's spend counts toward the person's total across features: 1.0 spent + a 0.6 chat hold (1.6) may start, and then a 0.2 draft is refused as budget_user; 1.0 spent + 0.4 held (1.4, below the cap) still lets one more start", [!!(await RES(2, TA, 'trip_chat', 0.6, false)).r?.r, code(await RES(2, TA, 'nudge_draft', 0.2, false))], [true, 'budget_user'])
  await cleanup()
  await spend(2, 'trip-chat', 1.0)
  eq('... 1.0 spent + 0.4 held = 1.4 is below 1.5, so a further 0.2 may start and the one after that may not', [!!(await RES(2, TA, 'ingest', 0.4, false)).r?.r, code(await RES(2, TA, 'nudge_draft', 0.2, false)) ?? 'ok', code(await RES(2, TA, 'nudge_draft', 0.2, false))], [true, 'ok', 'budget_user'])
  await cleanup()
  // feature caps
  eq('parse_receipt cap 1.00 a day per person: 0.15 holds start at 0 ... 0.90 (seven of them), the eighth is budget_feature (while the person total is still fine)', await (async () => { const o = []; for (let i = 0; i < 8; i++) o.push(code(await RES(3, TA, 'parse_receipt', 0.15, true)) ?? 'ok'); return o })(), ['ok', 'ok', 'ok', 'ok', 'ok', 'ok', 'ok', 'budget_feature'])
  eq('the same feature for someone else is unaffected, and trip_chat has no feature cap', [!!(await RES(2, TA, 'parse_receipt', 0.15, false)).r?.r, !!(await RES(3, TA, 'trip_chat', 0.6, true)).r?.r], [true, true])
  await cleanup()
  eq('ingest 0.50, nudge_draft 0.20, reorganize 1.00 per person per day: a first call starts at 0 spent even when its hold is above the cap (a 1.00 PDF hold at a 1.00 cap), the next one is refused',
    [code(await RES(3, TA, 'ingest', 0.51, true)) ?? 'ok', code(await RES(3, TA, 'ingest', 0.01, true)) ?? 'ok', code(await RES(3, TA, 'nudge_draft', 0.2, true)) ?? 'ok', code(await RES(3, TA, 'nudge_draft', 0.01, true)) ?? 'ok', code(await RES(3, TA, 'reorganize', 1.0, true)) ?? 'ok', code(await RES(3, TA, 'reorganize', 0.01, true)) ?? 'ok'],
    ['ok', 'budget_feature', 'ok', 'budget_feature', 'ok', 'budget_feature'])
  await cleanup()
  eq('a feature cap of 1.00 lets a first 1.00 hold start at 0 spent (a 20-page PDF), and a cap that is reached with real spend refuses', await (async () => { const a = code(await RES(2, TA, 'parse_receipt', 1.0, false)) ?? 'ok'; await cleanup(); await spend(2, 'parse-receipt', 1.0); return [a, code(await RES(2, TA, 'parse_receipt', 0.1, false))] })(), ['ok', 'budget_feature'])
  await cleanup()
  await cleanup()
  // site: day and month
  await db.query(`update ai_budget_config set daily_usd = 2 where scope = 'site'`)
  eq('site daily cap (set to 2.00 for the test): holds from different people add up, the one that would cross is budget_site', [code(await RES(1, TA, 'trip_chat', 0.6, true)) ?? 'ok', code(await RES(2, TA, 'trip_chat', 0.6, false)) ?? 'ok', code(await RES(3, TA, 'trip_chat', 0.6, false)) ?? 'ok', code(await RES(3, TA, 'trip_chat', 0.6, false)) ?? 'ok'], ['ok', 'ok', 'ok', 'budget_site'])
  await cleanup()
  await db.query(`update ai_budget_config set daily_usd = 15 where scope = 'site'`)
  await spend(null, 'ingest', 149.9, '0 seconds')
  await db.query(`update ai_usage set created_at = date_trunc('month', now() at time zone 'utc') at time zone 'utc' where id = $1`, [insertedUsage[0]])
  await db.query(`update ai_budget_config set daily_usd = 1000 where scope = 'site'`)
  eq('site monthly cap 150: 149.90 spent this month, a 0.20 hold is refused as budget_site (the daily cap is out of play)', code(await RES(2, TA, 'trip_chat', 0.2, false)), 'budget_site')
  eq('and a 0.05 hold still fits', !!(await RES(2, TA, 'nudge_draft', 0.05, false)).r?.r, true)
  await db.query(`update ai_budget_config set daily_usd = 15 where scope = 'site'`)
  await cleanup()
  // NULL cap = no cap; missing rows fail closed
  await db.query(`update ai_budget_config set daily_usd = NULL where scope = 'user:participant'`)
  eq('a NULL cap means no cap on that dimension', await (async () => { const o = []; for (let i = 0; i < 4; i++) o.push(code(await RES(2, TA, 'trip_chat', 0.6, false)) ?? 'ok'); return o })(), ['ok', 'ok', 'ok', 'ok'])
  await db.query(`update ai_budget_config set daily_usd = 1.5 where scope = 'user:participant'`)
  await cleanup()
  const siteRow = await q1(`select daily_usd, monthly_usd from ai_budget_config where scope='site'`)
  await db.query(`delete from ai_budget_config where scope = 'site'`)
  eq('a missing site row refuses everything (fail closed): budget_config', code(await RES(2, TA, 'trip_chat', 0.1, false)), 'budget_config')
  await db.query(`insert into ai_budget_config(scope,daily_usd,monthly_usd) values ('site',$1,$2)`, [siteRow.daily_usd, siteRow.monthly_usd])
  await db.query(`delete from ai_budget_config where scope = 'user:participant'`)
  eq('a missing user row refuses too: budget_config', code(await RES(2, TA, 'trip_chat', 0.1, false)), 'budget_config')
  await db.query(`insert into ai_budget_config(scope,daily_usd) values ('user:participant',1.5)`)
  // abandoned reservations stop counting after 15 minutes
  const stale = await RES(2, TA, 'trip_chat', 0.6, false); await RES(2, TA, 'trip_chat', 0.6, false); await RES(2, TA, 'trip_chat', 0.6, false)
  eq('three open holds (1.80, the cap is reached): a fourth is refused', code(await RES(2, TA, 'trip_chat', 0.6, false)), 'budget_user')
  await db.query(`update ai_budget_reservations set created_at = now() - interval '20 minutes' where id = $1`, [stale.r.r])
  eq('one hold older than 15 minutes is treated as abandoned: a new one fits, and the old one is marked expired', [!!(await RES(2, TA, 'trip_chat', 0.6, false)).r?.r, (await q1(`select status from ai_budget_reservations where id=$1`, [stale.r.r])).status], [true, 'expired'])
  eq('a late settle still closes an expired one', (await call('svc', `select ai_budget_settle($1,0.1,1,1) r`, [stale.r.r])).r.r, true)
  await db.query(`update ai_budget_reservations set created_at = now() - interval '90 days', status = 'settled'`)
  eq('the nightly cleanup deletes old closed rows and expires stale open ones', await (async () => { await db.query(`insert into ai_budget_reservations(user_id,feature,estimate_usd,created_at) values ($1,'trip_chat',0.6, now() - interval '1 hour')`, [U(2)]); const n = (await call('svc', `select ai_budget_expire_stale() n`)).r.n; return [n, (await q1(`select count(*)::int c from ai_budget_reservations where created_at < now() - interval '60 days'`)).c] })(), [1, 0])
  await cleanup()
  // ten requests at once: the number that gets through is exact (queued on one connection, but each call is one atomic function)
  const burst = await Promise.all(Array.from({ length: 10 }, () => RES(2, TA, 'trip_chat', 0.2, false)))
  eq('10 simultaneous 0.20 holds against a 1.50 cap: exactly 8 start (the eighth begins at 1.40, below the cap), 2 are refused with budget_user', [burst.filter(x => x.r?.r).length, burst.filter(x => code(x) === 'budget_user').length], [8, 2])
  const burst2 = await Promise.all(Array.from({ length: 12 }, (_, i) => RES(1 + (i % 3), TA, 'trip_chat', 1.2, true)))
  eq('site cap holds under a burst too (cap 2 for the test): two 1.2 holds from 3 people cannot both fit under 2.0', await (async () => { await cleanup(); await db.query(`update ai_budget_config set daily_usd = 2 where scope='site'`); const b = await Promise.all(Array.from({ length: 6 }, (_, i) => RES(1 + (i % 3), TA, 'trip_chat', 1.2, true))); await db.query(`update ai_budget_config set daily_usd = 15 where scope='site'`); return b.filter(x => x.r?.r).length })(), 1)
  ok('the function takes the site-wide advisory lock before it sums and inserts (single connection here, so asserted on the source)', (await q1(`select prosrc from pg_proc where proname='ai_budget_reserve'`)).prosrc.indexOf("pg_advisory_xact_lock(hashtext('ai_budget_site'))") > 0 && burst2.length === 12)
  await cleanup()

  // ---- the two public-link counters: same answers, no full-table DELETE on every call
  for (const t of ['payment_confirm', 'receipt_claim']) {
    ok(`${t}_rate_hit: the per-call DELETE is gone`, !/delete\s+from/i.test((await q1(`select prosrc from pg_proc where proname='${t}_rate_hit'`)).prosrc))
    await db.query(`delete from ${t}_rate_limits`)
    await db.query(`insert into ${t}_rate_limits(key,window_start,hits) values ('old', now() - interval '3 days', 5)`)
    const hit = k => call('svc', `select ${t}_rate_hit($1, 2, 60) r`, [k])
    eq(`${t}_rate_hit: limit 2 -> true, true, false; an old row is left for the purge cron`, [(await hit('k')).r.r, (await hit('k')).r.r, (await hit('k')).r.r, (await q1(`select count(*)::int c from ${t}_rate_limits where key='old'`)).c], [true, true, false, 1])
    eq(`${t}_rate_hit: service role only`, [(await call(2, `select ${t}_rate_hit('x', 2, 60) r`)).e?.code, (await call('anon', `select ${t}_rate_hit('x', 2, 60) r`)).e?.code], ['42501', '42501'])
    await db.query(`delete from ${t}_rate_limits`)
  }
  eq('cron: with no pg_cron the migration made no job; with it, exactly the one nightly expiry job', (await q1(`select case when to_regnamespace('cron') is null then 0 else (select count(*)::int from cron.job where jobname = 'ai-budget-expire') end n`)).n, (await q1(`select (to_regnamespace('cron') is not null)::int n`)).n)

  // ---- tidy: leave the shared database as the later parts expect it
  await cleanup()
  await db.query(`delete from rate_limits where user_id in ($1,$2,$3)`, [U(1), U(2), U(3)])
  await db.query(`delete from trip_participants where trip_id=$1`, [TA])
  await db.query(`delete from trips where id=$1`, [TA])

  // ---- the rollback file: the old bodies are back (the caller's numbers count again, the public counters delete old rows again), the spend functions and the cron job are gone; the migration goes back on
  {
    const RB = fs.readFileSync(path.join(ROOT, 'supabase/rehearsal/20261221100000_ai_budget_rollback.sql'), 'utf8')
    ok('rollback: starts with the transaction and both timeouts', /BEGIN;\s*SET LOCAL lock_timeout = '5s';\s*SET LOCAL statement_timeout = '60s';/.test(RB))
    const acl = async () => (await db.query(`select proname, proacl::text a from pg_proc where proname in ('consume_rate_limit','payment_confirm_rate_hit','receipt_claim_rate_hit') order by 1`)).rows
    const aclBefore = await acl()
    await db.exec(RB)
    eq('rollback: the spend functions are gone', (await db.query(`select 1 from pg_proc where proname in ('ai_budget_reserve','ai_budget_settle','ai_budget_expire_stale')`)).rows.length, 0)
    const src = async n => (await db.query(`select prosrc from pg_proc where proname=$1`, [n])).rows[0].prosrc
    ok('rollback: consume_rate_limit takes the caller\'s numbers again', (await src('consume_rate_limit')).includes('LEAST(p_capacity'))
    ok('rollback: the public-link counters delete old rows again', /delete\s+from/i.test(await src('payment_confirm_rate_hit')) && /delete\s+from/i.test(await src('receipt_claim_rate_hit')))
    eq('rollback: grants of those three functions untouched', await acl(), aclBefore)
    eq('rollback: the tables are kept', (await db.query(`select count(*)::int n from pg_class where relname in ('rate_limit_config','ai_budget_config','ai_budget_reservations')`)).rows[0].n, 3)
    await db.exec(RB)   // twice is fine
    await db.exec(fs.readFileSync(MIGC, 'utf8'))
    ok('the migration goes back on after a rollback', (await src('consume_rate_limit')).includes('rate_limit_config') && (await db.query(`select 1 from pg_proc where proname='ai_budget_reserve'`)).rows.length === 1)
  }
}
