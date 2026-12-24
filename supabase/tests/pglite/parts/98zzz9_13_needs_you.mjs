// ======================================================================================================================================
// NEEDS YOU (20261224090000, P13): my_dashboard() with attention_items. What each rule counts is held against the app's to-do engine in
// supabase/tests/contract/cases/needsYou.ts, and the rehearsal is run by the rehearsaldashboard and livethird suites. Here: the migration itself
// (pre-flight, twice, rollback, grants), that every earlier field is unchanged, and the cost on a big account. On its OWN live-shaped database.
// ======================================================================================================================================
{
  const { buildLiveDb, migrations, LIVE_NEWEST } = await import('../../lib/liveDb.mjs')
  const { db: ndb, problems } = await buildLiveDb()
  eq('needs you: the live-shaped database builds', problems, [])
  const reset = () => ndb.exec('RESET ROLE; SET search_path = public, extensions')
  const file = f => fs.readFileSync(path.join(ROOT, 'supabase', f), 'utf8')
  for (const f of migrations().filter(m => m.slice(0, 14) > LIVE_NEWEST && m.slice(0, 14) < '20261223160000')) {
    await ndb.exec(`BEGIN;\n${file('migrations/' + f)}\n;COMMIT;`); await reset()
  }
  const MIGN = 'migrations/20261224090000_needs_you.sql'
  const rows = async (sql, p) => (await ndb.query(sql, p)).rows
  const run = async sql => { try { await ndb.exec(`BEGIN;\n${sql}\n;COMMIT;`); await reset(); return null } catch (e) { await ndb.exec('ROLLBACK').catch(() => {}); await reset(); return e.message } }
  const fn = async () => (await rows(`select md5(prosrc) m, prosecdef d, provolatile v, proconfig::text c, has_function_privilege('anon', oid, 'EXECUTE') a, has_function_privilege('authenticated', oid, 'EXECUTE') u
    from pg_proc where pronamespace = 'public'::regnamespace and proname = 'my_dashboard'`))
  const OLD = '0f5910a0af912c67720d0934f9aa6a18'   // my_dashboard() as the public hotfix (20261223148000) left it
  eq('the version replaced is the one the header names', (await fn())[0].m, OLD)
  const oldSrc = (await rows(`select prosrc from pg_proc where proname = 'my_dashboard'`))[0].prosrc

  // ---- the account the cost is measured on: one person on 50 trips, each with 200 expenses and 100 to-dos (fixtures, triggers off)
  const ME = U(9613), BOSS = U(9614)
  await ndb.exec(`insert into auth.users(id, email) values ('${ME}', 'needs-me@invalid.example'), ('${BOSS}', 'needs-boss@invalid.example');
    set session_replication_role = replica;
    insert into public.trips(id, name, location, created_by, start_date, end_date, base_currency, confirmation_enabled, capacity_limit, settlement_snapshot)
      select ('13000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid, 'Big ' || n, 'x', '${BOSS}', current_date + 90 - n * 2, current_date + 94 - n * 2, 'GBP', true, 8, case when n % 5 = 0 then '{"transactions":[]}'::jsonb end
      from generate_series(1, 50) n;
    insert into public.trip_participants(trip_id, user_id, role, confirmation_status, confirmed_at)
      select t.id, u.id, u.role::participant_role, 'confirmed', now() from public.trips t, (values ('${ME}'::uuid, 'participant'), ('${BOSS}'::uuid, 'organizer')) u(id, role) where t.created_by = '${BOSS}';
    insert into public.expenses(id, trip_id, paid_by, amount, currency, description, ai_parsed, status, participant_ids, claims_sent_at)
      select gen_random_uuid(), t.id, '${BOSS}', 10, 'GBP', 'e', g % 4 = 0, case when g % 4 = 0 then 'unallocated'::expense_status end, case when g % 8 = 0 then null else array['${ME}'::uuid] end, case when g % 4 = 0 then now() end
      from public.trips t, generate_series(1, 200) g where t.created_by = '${BOSS}';
    insert into public.expense_line_items(id, expense_id, name_original, quantity, unit_price, subtotal, total_amount, line_number, shared_by_all)
      select gen_random_uuid(), e.id, 'l', 3, 1, 3, 3, g, g = 3 from public.expenses e, generate_series(1, 3) g where e.ai_parsed;
    insert into public.expense_item_claims(expense_id, line_item_id, user_id, quantity_claimed, amount_owed, source, created_by)
      select l.expense_id, l.id, '${BOSS}', 1, 1, 'self', '${BOSS}' from public.expense_line_items l where l.line_number = 1;
    insert into public.expense_item_claims(expense_id, line_item_id, user_id, quantity_claimed, amount_owed, source, created_by)
      select l.expense_id, l.id, '${ME}', 1, 1, 'self', '${ME}' from public.expense_line_items l where l.line_number = 2 and random() < 0.3;
    insert into public.trip_actions(id, trip_id, title, created_by, assigned_to, deadline_kind, due_date)
      select gen_random_uuid(), t.id, 'a', '${BOSS}', case when g % 2 = 0 then '${ME}'::uuid end, 'fixed', current_date - (g % 3) from public.trips t, generate_series(1, 100) g where t.created_by = '${BOSS}';
    insert into public.trip_action_completions(action_id, user_id, trip_id) select id, '${ME}', trip_id from public.trip_actions where assigned_to is null and random() < 0.5;
    insert into public.planning_sections(id, trip_id, section_type, title) select gen_random_uuid(), t.id, 'accommodation', 'q' from public.trips t, generate_series(1, 10) g where t.created_by = '${BOSS}';
    insert into public.options(id, section_id, title) select gen_random_uuid(), s.id, 'o' from public.planning_sections s, generate_series(1, 3);
    insert into public.settlements(trip_id, from_user_id, to_user_id, amount, currency, status, settled_at, created_by)
      select t.id, '${ME}', '${BOSS}', 5, 'GBP', 'suggested', now(), '${BOSS}' from public.trips t, generate_series(1, 5) where t.created_by = '${BOSS}';
    set session_replication_role = origin;
    analyze;`)
  const asMe = async work => {
    await ndb.query(`select set_config('request.jwt.claims', $1, false), set_config('request.jwt.claim.sub', $2, false)`, [JSON.stringify({ sub: ME, role: 'authenticated' }), ME])
    await ndb.exec('SET ROLE authenticated')
    try { return await work() } finally { await reset(); await ndb.query(`select set_config('request.jwt.claims', '', false), set_config('request.jwt.claim.sub', '', false)`) }
  }
  const call = () => asMe(async () => (await rows('select public.my_dashboard() j'))[0].j)
  const timed = () => asMe(async () => {
    const times = []
    for (let i = 0; i < 5; i++) { const t0 = performance.now(); await ndb.query('select public.my_dashboard()'); times.push(performance.now() - t0) }
    return times.sort((a, b) => a - b)[2]
  })
  // the plan of the body itself (a function call hides it): which tables are read from end to end
  const seqScans = () => asMe(async () => {
    const src = (await rows(`select prosrc from pg_proc where proname = 'my_dashboard'`))[0].prosrc
    const plan = (await rows(`explain (format json) ${src}`))[0]['QUERY PLAN']
    const found = new Set()
    const walk = n => { if (n['Node Type'] === 'Seq Scan') found.add(n['Relation Name']); for (const c of n.Plans ?? []) walk(c) }
    walk(plan[0].Plan)
    return found
  })
  const before = await call()
  const oldMs = await timed()
  const oldSeq = await seqScans()

  // ---- pre-flight: another body -> a loud failure and nothing changed
  await ndb.exec(`do $x$ begin execute replace(pg_get_functiondef('public.my_dashboard()'::regprocedure), 'WITH me AS', '/* edited */ WITH me AS'); end $x$`)
  const edited = (await fn())[0].m
  const refusal = await run(file(MIGN))
  ok('pre-flight: an unexpected my_dashboard is refused by name', !!refusal && refusal.includes('not the version this was written from'), refusal)
  eq('... and left as it was', (await fn())[0].m, edited)
  await ndb.exec(`do $x$ begin execute replace(pg_get_functiondef('public.my_dashboard()'::regprocedure), '/* edited */ WITH me AS', 'WITH me AS'); end $x$`)
  eq('(put back)', (await fn())[0].m, OLD)
  eq('pre-flight: a missing column is named', await (async () => {
    await ndb.exec('alter table public.expense_line_items rename column shared_by_all to shared_by_all_x')
    const m = await run(file(MIGN))
    await ndb.exec('alter table public.expense_line_items rename column shared_by_all_x to shared_by_all')
    return !!m && m.includes('expense_line_items.shared_by_all')
  })(), true)

  // ---- apply, twice
  const version = async () => (await ndb.exec(file('rehearsal/20261224090000_needs_you_preflight.sql'))).filter(r => r?.rows?.length).map(r => r.rows)
  eq('preflight file before: from the expected version, nothing missing', [(await version())[0][0].version, (await version()).length], ['from 20261223110000', 2])
  eq('applies', await run(file(MIGN)), null)
  const applied = (await fn())[0]
  eq('applies again', await run(file(MIGN)), null)
  eq('... to the same function', (await fn())[0], applied)
  eq('SECURITY INVOKER, STABLE, pinned search_path, closed to anon', [applied.d, applied.v, applied.c, applied.a, applied.u], [false, 's', '{"search_path=public, pg_temp"}', false, true])
  eq('preflight file after: already applied', (await version())[0][0].version, 'already applied')

  // ---- every earlier field is unchanged; only "attention" and the new list differ
  const after = await call()
  const rest = list => list.map(({ attention, attention_items, ...e }) => e)
  eq('the same trips in the same order with the same fields', rest(after), rest(before))
  ok('... all 50 are there', after.length >= 50, after.length)
  ok('attention is the sum of attention_items, on every trip', after.every(e => e.attention === e.attention_items.reduce((n, i) => n + i.n, 0)))
  ok('... and something is counted', after.some(e => e.attention_items.some(i => i.kind === 'todos')) && after.some(e => e.attention_items.some(i => i.kind === 'receipts')))

  // ---- review 115 section 7 row 4: a payment of mine the receiver says has not arrived is something I have to answer
  {
    const trip = n => `13000000-0000-0000-0000-${String(n).padStart(12, '0')}`
    const items = async () => Object.fromEntries((await call()).map(e => [e.trip.id, e.attention_items]))
    const respond = (list, n) => list[trip(n)]?.find(i => i.kind === 'respond_payment')?.n ?? 0
    const nobody = await items()
    ok('respond_payment: nothing flagged, nothing counted', Object.values(nobody).every(l => !l.some(i => i.kind === 'respond_payment')))
    // 1 coming and not frozen; 5 frozen; 48 finished; 2 I said no; 3 archived; 4 hidden; 6 flagged but since confirmed; 7 waiting and not flagged; 8 flagged, but sent TO me
    await ndb.exec(`set session_replication_role = replica;
      insert into public.settlements(trip_id, from_user_id, to_user_id, amount, currency, status, settled_at, created_by, receipt_disputed_at)
        select ('13000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid, '${ME}', '${BOSS}', 7, 'GBP', 'marked_paid', now(), '${ME}', now() from unnest(array[1, 1, 5, 48, 2, 3, 4]) n;
      insert into public.settlements(trip_id, from_user_id, to_user_id, amount, currency, status, settled_at, created_by, receipt_disputed_at) values
        ('${trip(6)}', '${ME}', '${BOSS}', 7, 'GBP', 'confirmed', now(), '${ME}', null), ('${trip(7)}', '${ME}', '${BOSS}', 7, 'GBP', 'marked_paid', now(), '${ME}', null),
        ('${trip(8)}', '${BOSS}', '${ME}', 7, 'GBP', 'marked_paid', now(), '${BOSS}', now());
      update public.trip_participants set confirmation_status = 'declined', confirmed_at = null where trip_id = '${trip(2)}' and user_id = '${ME}';
      update public.trips set archived_at = now() where id = '${trip(3)}';
      update public.trip_participants set hidden_at = now() where trip_id = '${trip(4)}' and user_id = '${ME}';
      set session_replication_role = origin;`)
    const got = await items()
    eq('respond_payment: one per flagged payment of mine; frozen, finished and declined count; archived and hidden do not', [1, 5, 48, 2, 3, 4, 6, 7, 8].map(n => respond(got, n)), [2, 1, 1, 1, 0, 0, 0, 0, 0])
    const order = ['offer', 'reply', 'confirm_payment', 'respond_payment', 'pay', 'questions', 'receipts', 'todos', 'offer_place']
    ok('respond_payment: it sits after confirm_payment, and attention is still the sum', (await call()).every(e => e.attention === e.attention_items.reduce((a, i) => a + i.n, 0)
      && JSON.stringify(e.attention_items.map(i => i.kind)) === JSON.stringify(order.filter(k => e.attention_items.some(i => i.kind === k)))))
    ok('(the frozen trip has both kinds, so the order is really checked)', JSON.stringify(got[trip(5)].map(i => i.kind)).includes('"respond_payment","pay"'), got[trip(5)])
  }

  // ---- cost
  const newMs = await timed()
  const newSeq = await seqScans()
  console.log(`needs you, 50 trips x 200 expenses x 100 to-dos: before ${oldMs.toFixed(0)} ms, after ${newMs.toFixed(0)} ms (${(newMs / oldMs).toFixed(2)}x); seq scans before [${[...oldSeq]}], after [${[...newSeq]}]`)
  // the ratio is logged above; the bound is wide on purpose, because the two are timed seconds apart on a machine that may be busy (measured 0.5x to 0.9x)
  ok('not far slower than the old function', newMs <= oldMs * 3 + 100, { oldMs, newMs })
  const big = ['expenses', 'trip_actions', 'trip_action_completions', 'expense_item_claims', 'expense_line_items', 'expense_claim_responses']
  eq('no large table is read end to end that was not before', big.filter(t => newSeq.has(t) && !oldSeq.has(t)), [])

  // ---- rollback and back
  eq('the rollback file runs', await run(file('rehearsal/20261224090000_needs_you_rollback.sql')), null)
  eq('... to the earlier function, body for body', [(await fn())[0].m, (await rows(`select prosrc from pg_proc where proname = 'my_dashboard'`))[0].prosrc === oldSrc], [OLD, true])
  eq('... and it applies again', await run(file(MIGN)), null)
  await ndb.close?.()
}
