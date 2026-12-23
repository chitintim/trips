// ======================================================================================================================================
// THIRD RELEASE, THE COMBINED STATE: every 20261223 migration applied in live order (with the later money lockdown on top, the strictest state).
// Grants and row security of the end state; deleting a sign-in account in every state a person can be in; the packages meeting each other.
// ======================================================================================================================================
{
  const q = async (sql, params) => { await jwt(null); return (await db.query(sql, params)).rows }
  const q1 = async (sql, params) => (await q(sql, params))[0]
  const run = async sql => { await jwt(null); return db.exec(sql) }
  const P = n => U(n === 8 ? 10 : 8600 + n)   // 8 = the shared database's site admin
  const T3 = n => `10000000-0000-0000-0000-000000ab${String(n).padStart(4, '0')}`
  const tryq = async (sql, params) => { try { await q(sql, params); return null } catch (e) { return e.message } }

  // tidy the earlier parts' stand-ins: the live cascade stand-in, and a placeholder question_vote_tally left open to everyone (the real one's grants are
  // checked by 96a_decide.mjs and the questions rehearsal)
  await run(`DROP TRIGGER IF EXISTS known_gaps_user_gone ON auth.users; DROP FUNCTION IF EXISTS public.handle_known_gaps_user_gone();
    REVOKE ALL ON FUNCTION public.question_vote_tally(uuid, boolean) FROM PUBLIC, anon`)

  // the live tie between profile and sign-in account (the migrations never touch it). NOT VALID: earlier parts made profiles without sign-ins.
  await run(`ALTER TABLE users ADD CONSTRAINT users_id_fkey FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE NOT VALID`)

  // ---- grants and row security
  {
    const rpcs = JSON.parse(fs.readFileSync(path.join(ROOT, 'supabase/tests/lib/client-rpcs.json'), 'utf8'))
    const migB = fs.readFileSync(M + '20261221090000_api_surface_hardening.sql', 'utf8')
    const listB = name => [...new RegExp(`v_${name} text\\[\\] := ARRAY\\[([^\\]]*)\\]`).exec(migB)[1].matchAll(/'([^']+)'/g)].map(x => x[1])
    const absent = new Set([...FOURTH_NEW, ...listB('anon'), ...listB('auth'), ...listB('svc')])   // several of these are live-only and not in this stub; the fourth batch is not applied here
    const lacking = async (names, role) => { const out = []; for (const n of names) { const r = await q1(`select count(*)::int n, coalesce(bool_and(has_function_privilege($2, p.oid, 'EXECUTE')), false) x from pg_proc p where p.pronamespace='public'::regnamespace and p.proname=$1`, [n, role]); if ((!r.n && !absent.has(n)) || (r.n && !r.x)) out.push(n) } return out }
    eq('third: every RPC the web app calls is granted to signed-in people', await lacking(rpcs.src, 'authenticated'), [])
    eq('third: every RPC an edge function calls is granted to the service role', await lacking(rpcs.functions, 'service_role'), [])
    const fns = await q(`select p.proname n, has_function_privilege('anon', p.oid, 'EXECUTE') a, has_function_privilege('authenticated', p.oid, 'EXECUTE') u, p.prorettype = 'trigger'::regtype trig,
      exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x where x.grantee = 0 and x.privilege_type = 'EXECUTE') pub
      from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')`)
    const real = fns.filter(f => !/^(scratch|tst_|_t_|test_|h_)/.test(f.n))
    eq('third: nothing is open to PUBLIC', real.filter(f => f.pub).map(f => f.n).sort(), [])
    eq('third: anon may call only the sign-up functions and health_ping', real.filter(f => f.a && f.n !== 'health_ping' && !listB('anon').includes(f.n)).map(f => f.n).sort(), [])
    eq('third: no trigger function is callable through the API', real.filter(f => f.trig && (f.a || f.u)).map(f => f.n).sort(), [])
    for (const t of ['calendar_feed_links', 'storage_cleanup_queue', 'account_deletions', 'payment_handles', 'client_direct_writes'])
      ok(`third: row security on ${t}`, (await q1(`select relrowsecurity r from pg_class where oid = ('public.' || $1)::regclass`, [t])).r)
    for (const t of ['calendar_feed_links', 'storage_cleanup_queue'])
      ok(`third: ${t} closed to signed-in people`, !(await q1(`select has_table_privilege('authenticated', $1, 'SELECT') s`, ['public.' + t])).s)
  }

  // ---- fixtures: sign-ins made the way Auth makes them, so the live sign-up trigger makes the profile row
  await run(`ALTER TABLE auth.users ENABLE TRIGGER on_auth_user_created`)
  const signUp = async (n, confirmed) => {
    await q(`insert into auth.users(id, email, raw_user_meta_data, created_at, updated_at, email_confirmed_at, confirmed_at, last_sign_in_at) values ($1,$2,'{"full_name":"Third Person","first_name":"Third"}', now() - interval '400 days', now() - interval '400 days', $3, $3, $3)`,
      [P(n), `third${n}@example.invalid`, confirmed ? new Date(0).toISOString() : null])
    await q(`insert into users(id, full_name, email) values ($1,'Third Person',$2) on conflict (id) do nothing`, [P(n), `third${n}@example.invalid`])
  }
  const profile = async n => q1(`select full_name, deleted_at is not null gone from users where id=$1`, [P(n)])
  const dropLogin = n => tryq(`delete from auth.users where id=$1`, [P(n)])
  const delSelf = async n => (await call('svc', `select delete_account($1,$1) j`, [P(n)])).r?.j
  const trip = async (n, creator, members) => {
    await q(`insert into trips(id,name,created_by,base_currency,location,start_date,end_date) values ($1,$2,$3,'GBP','x','2999-01-01','2999-01-10')`, [T3(n), 'Third ' + n, P(creator)])
    for (const [u, role] of members) await q(`insert into trip_participants(trip_id,user_id,role,active) values ($1,$2,$3,true)`, [T3(n), P(u), role])
    return T3(n)
  }
  const expense = async (t, payer, sharers) => {
    const id = (await q1(`insert into expenses(trip_id,paid_by,amount,currency,description) values ($1,$2,$3,'GBP','third') returning id`, [t, P(payer), 10 * sharers.length])).id
    for (const u of sharers) await q(`insert into expense_splits(expense_id,user_id,amount) values ($1,$2,10)`, [id, P(u)])
    return id
  }
  for (const [n, confirmed] of [[1, false], [2, true], [3, true], [4, true], [5, true], [6, true], [7, true], [9, false]]) await signUp(n, confirmed)

  // 1. never confirmed
  eq('matrix never confirmed: the login goes, and the profile with it', [await dropLogin(1), await profile(1)], [null, undefined])
  // 2. confirmed, on no trip: deleted from the dashboard, or by themself
  eq('matrix confirmed, no trips: the login goes, and the profile with it', [await dropLogin(2), await profile(2)], [null, undefined])
  const own = await delSelf(3)
  ok('matrix confirmed, no trips, deletes their account: a hard delete of the login is then refused, the row is kept', own?.ok && /money records/.test(await dropLogin(3) ?? '') && (await profile(3))?.full_name === 'Deleted member')
  // 3. on a trip with no money
  const quiet = await trip(1, 7, [[7, 'organizer'], [4, 'participant']])
  const q4 = await delSelf(4)
  eq('matrix on a trip, no money: deleted; off the trip the way Leave does it', [q4?.ok, await q1(`select active, left_at is not null "left" from trip_participants where trip_id=$1 and user_id=$2`, [quiet, P(4)])], [true, { active: false, left: true }])
  ok('... and the login is closed softly, not removed', /money records/.test(await dropLogin(4) ?? '') && (await profile(4))?.gone)
  // 4. on a trip with money
  const paid = await trip(2, 7, [[7, 'organizer'], [5, 'participant']])
  const ex = await expense(paid, 7, [7, 5])
  eq('matrix with money, owing: the account is refused', (await delSelf(5))?.blockers?.map(b => b.kind), ['balance'])
  ok('... and the login cannot be deleted from the dashboard', /money records/.test(await dropLogin(5) ?? ''))
  await q(`insert into settlements(trip_id,from_user_id,to_user_id,amount,currency,status,created_by,settled_at) values ($1,$2,$3,10,'GBP','confirmed',$2,now())`, [paid, P(5), P(7)])
  const rows = async () => JSON.stringify([await q(`select * from expenses where id=$1`, [ex]), await q(`select user_id, amount from expense_splits where expense_id=$1 order by 1`, [ex])])
  const before = await rows()
  eq('matrix with money, settled: anonymised, money untouched', [(await delSelf(5))?.ok, await rows() === before, (await profile(5))?.gone], [true, true, true])
  ok('matrix creator of a trip with others: the login cannot be deleted from the dashboard', /money records|trips other people/.test(await dropLogin(7) ?? ''))
  // 5. anonymised twice is harmless
  eq('matrix anonymised: asking again says already', (await delSelf(5))?.already, true)
  // 6. a test account on a test trip with money, removed by the site admin (the flag set by its one setter)
  const tt = await trip(3, 8, [[8, 'organizer'], [6, 'participant']])
  await expense(tt, 8, [8, 6])
  ok('matrix test account: only the setter flags it', !(await call(10, `select set_user_test_flag($1,true)`, [P(6)])).e)
  const t6 = (await call('svc', `select delete_account($1,$2) j`, [P(6), P(8)])).r?.j
  eq('matrix test account: removed despite money', [t6?.ok, (await profile(6))?.gone], [true, true])
  // the abandoned-sign-up purge still works on this schema, and keeps anyone a calendar link or payment details point at
  await signUp(10, false)
  await q(`insert into calendar_feed_links(user_id, token_hash) values ($1,'third-release-hash')`, [P(9)])
  const purged = (await q1(`select public.purge_abandoned_signups(false, 30) j`)).j
  eq('purge on the merged schema: the unused account goes, the one with a calendar link stays', [purged.accounts.map(a => a.id).includes(P(10)), await profile(10), !!(await profile(9))], [true, undefined, true])
  // invite-signup's path: a new sign-in account still gets its profile
  await q(`insert into auth.users(id, email, raw_user_meta_data) values ($1,'third11@example.invalid','{"full_name":"New Comer"}')`, [P(11)])
  ok('a new sign-up still gets a profile row', !!(await profile(11)))

  // ---- archive meets calendar links, money functions, reminders mute and deletion
  {
    const a = await trip(4, 7, [[7, 'organizer'], [9, 'participant']])
    const link = (await call(8607, `select calendar_link_create($1) j`, [a])).r?.j
    const exa = await expense(a, 7, [7, 9])
    ok('archive', !(await call(8607, `select set_trip_archived($1,true)`, [a])).e)
    await fails('archived: no new calendar link for it', 8609, `select calendar_link_create($1)`, [a], { hint: 'archived' })
    ok('archived: a calendar link can still be switched off', !(await call(8607, `select calendar_link_revoke($1) j`, [link.id])).e)
    const all = (await call(8607, `select calendar_link_create(null) j`)).r?.j
    const feed = (await call('svc', `select calendar_feed(encode(sha256(convert_to($1,'UTF8')),'hex')) j`, [all.token])).r?.j
    ok('archived: left out of the all-trips calendar', feed.trips.some(t => t.id === paid) && feed.trips.every(t => t.id !== a), feed.trips.map(t => t.id))
    // each as someone who could otherwise do it, so that only the archive can be what refuses
    await fails('archived: record a payment', 8609, `select record_payment($1,$2,1,null,$3)`, [a, P(7), '00000000-0000-0000-0000-0000000ab0a1'], { hint: 'archived' })
    await fails('archived: delete an expense', 8607, `select delete_expense($1)`, [exa], { hint: 'archived' })
    ok('archived: muting its reminders is still allowed', !(await call('svc', `update trip_participants set reminders_muted=true where trip_id=$1 and user_id=$2`, [a, P(9)])).e)
    await q(`update trips set settlement_snapshot = jsonb_build_object('balances', jsonb_build_array(jsonb_build_object('userId',$2::text,'name','Third Person','netBalance',0))) where id=$1`, [a, P(9)])
    await run(`GRANT UPDATE ON users TO authenticated`)
    const renamed = await call(8609, `update users set full_name='Renamed Third' where id=$1 returning id`, [P(9)])
    ok('archived: a person can still rename themself, and the stored name follows', !renamed.e && (await q1(`select settlement_snapshot->'balances'->0->>'name' n from trips where id=$1`, [a])).n === 'Renamed Third', renamed.e?.message)
  }

  // ---- the Health tab is green on the two doors after all of it
  {
    const h = (await call(10, 'select public.admin_health() j')).r?.j
    const surface = h?.checks?.find(c => c.key === 'surface')
    eq('third: no new door for signed-out visitors, every table protected', [surface?.details?.functions_open_to_signed_out_beyond_the_list, surface?.details?.functions_open_to_everyone], [0, 0])
  }
}
