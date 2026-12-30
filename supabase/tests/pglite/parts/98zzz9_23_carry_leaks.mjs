// ======================================================================================================================================
// SECURITY REVIEW of release 3, pass 4, and MONEY REVIEW S1 (20261224140000, 20261224090000).
//   M1: the carry-over guard must not tell a caller who may not write a carry anything about the figures, the people or the trips.
//   S2: carrying a balance off a frozen trip must not take away a listed payment somebody still needs, nor let somebody who does not organise that trip change its list.
//   Held: somebody owes only through money sent TO them that they have not confirmed. Nothing is carried off them, and my_pay_held says so.
// ======================================================================================================================================
{
  const live = await import('../../lib/liveDb.mjs')
  const { HOTFIX_AT } = await import('../../lib/hotfixAt.mjs')
  const { db: d, problems } = await live.buildLiveDb()
  eq('leaks: the live-shaped database builds', problems, [])
  const reset = () => d.exec('RESET ROLE; SET search_path = public, extensions')
  for (const f of live.migrations().filter(f => f.slice(0, 14) > live.LIVE_NEWEST && !f.includes('lockdown'))) {
    try { await d.exec(`BEGIN;\n${f.startsWith('20261224130000') ? HOTFIX_AT : ''}${fs.readFileSync(path.join(ROOT, 'supabase/migrations', f), 'utf8')}\n;COMMIT;`) } catch (e) { await d.exec('ROLLBACK').catch(() => {}); eq(`leaks: ${f} applies`, e.message, null) }
    await reset()
  }
  const claims = async uid => {
    const c = uid === 'anon' ? { role: 'anon' } : uid ? { sub: uid, role: 'authenticated' } : null
    await d.query(`select set_config('request.jwt.claims', $1, false), set_config('request.jwt.claim.sub', $2, false), set_config('request.jwt.claim.role', $3, false)`, [c ? JSON.stringify(c) : '', c?.sub ?? '', c?.role ?? ''])
  }
  const own = async (sql, p) => { await reset(); await claims(null); return (await d.query(sql, p)).rows }
  const as = async (uid, sql, p) => {
    await reset(); await claims(uid); await d.exec(`SET ROLE ${uid === 'anon' ? 'anon' : 'authenticated'}`)
    try { const r = await d.query(sql, p); return { rows: r.rows, n: r.affectedRows ?? r.rows.length } } catch (e) { return { e } } finally { await reset(); await claims(null) }
  }
  const said = x => x.e ? (x.e.hint || x.e.code) : 'ok'
  const whole = x => x.e ? [x.e.code, x.e.message, x.e.hint ?? null, x.e.detail ?? null] : ['ok', x.n]
  const P = n => U(200 + n)
  let seq = 0
  const mk = async (people, { by = people[0], done = true, cur = 'GBP' } = {}) => {
    const id = `10000000-0000-0000-0000-0000023${String(++seq).padStart(5, '0')}`
    await own(`insert into trips(id,name,location,created_by,base_currency,start_date,end_date,status) values ($1,'leak','x',$2,$3,current_date-10,current_date-7,$4)`, [id, P(by), cur, done ? 'trip_completed' : 'trip_ongoing'])
    for (const n of people) await own(`insert into trip_participants(trip_id,user_id,role) values ($1,$2,$3) on conflict (trip_id,user_id) do update set role = excluded.role`, [id, P(n), n === by ? 'organizer' : 'participant'])
    return id
  }
  const expense = async (t, payer, amount, ...owers) => {
    const id = crypto.randomUUID()
    await own(`insert into expenses(id,trip_id,paid_by,amount,currency,description,payment_date) values ($1,$2,$3,$4,'GBP','e',current_date-8)`, [id, t, P(payer), amount])
    for (const u of owers) await own(`insert into expense_splits(expense_id,user_id,amount) values ($1,$2,$3)`, [id, P(u), amount / owers.length])
  }
  const payment = (t, from, to, amount, status) => own(`insert into settlements(trip_id,from_user_id,to_user_id,amount,currency,status,created_by,settled_at) values ($1,$2,$3,$4,'GBP',$5,$2,now()) returning id`, [t, P(from), P(to), amount, status])
  const freeze = t => own(`update trips set settlement_snapshot = '{}'::jsonb, settlement_snapshot_at = now() where id = $1`, [t])
  const direct = (who, target, source, from, to, amount, { tail = '', cur = 'GBP' } = {}) => as(who === 'anon' ? 'anon' : P(who),
    `insert into settlement_carryovers(trip_id,source_trip_id,from_user_id,to_user_id,amount,currency,created_by) values ($1,$2,$3,$4,$5,$6,$7) ${tail}`,
    [target, source, P(from), P(to), amount, cur, P(who === 'anon' ? 9 : who)])
  const rpc = (who, target, source, from, to, amount) => as(P(who), `select add_settlement_carryover($1,$2,$3,$4,$5,'GBP')`, [target, source, P(from), P(to), amount])
  const lines = async () => (await own(`select count(*)::int n from settlement_carryovers`))[0].n

  // ------------------------------------------------------------------------------------------------- M1
  // source: 1 organises, 2 owes 3 137.42, 4 was removed, 5 is an ordinary member. 9 is a stranger. 6 organises another trip and is not on the source.
  const S = await mk([1, 2, 3, 4, 5])
  await expense(S, 3, 137.42, 2)
  await own(`update trip_participants set active = false where trip_id = $1 and user_id = $2`, [S, P(4)])
  const T5 = await mk([5, 2, 3]), T6 = await mk([6, 2, 3]), T1 = await mk([1, 2, 3])
  const FROZEN = await mk([1, 2, 3]); await freeze(FROZEN)
  const RLS = ['42501', 'new row violates row-level security policy for table "settlement_carryovers"', null, null]
  const callers = [
    ['a stranger', 9, [S, T1, FROZEN]],
    ['a removed member', 4, [S, T1, FROZEN]],
    ['a member who is not an organiser', 5, [S, T1, FROZEN]],
    ['an organiser of the target who is not on the source', 6, [T6, T1]],
  ]
  const probes = async () => {
    for (const [label, who, targets] of callers) {
      const got = []
      for (const t of targets) {
        for (const amount of [1, 137.42, 137.43, 99999]) got.push(whole(await direct(who, t, S, 2, 3, amount)))
        got.push(whole(await direct(who, t, S, 3, 2, 0.01)))                 // the other way round
        got.push(whole(await direct(who, t, S, 9, 3, 0.01)))                 // somebody not on the trip
        got.push(whole(await direct(who, t, S, 2, 3, 500, { cur: 'EUR' })))  // a currency neither counts in
        got.push(whole(await direct(who, t, S, 2, 3, 500, { tail: 'on conflict (source_trip_id,from_user_id,to_user_id) do nothing' })))
        got.push(whole(await direct(who, t, S, 2, 3, 500, { tail: 'on conflict (source_trip_id,from_user_id,to_user_id) do update set amount = excluded.amount' })))
      }
      got.push(whole(await direct(who, targets[0], FROZEN, 2, 3, 1)))        // another source trip, frozen
      got.push(whole(await direct(who, targets[0], '10000000-0000-0000-0000-00000000dead', 2, 3, 1)))   // no such source trip
      eq(`M1: ${label}: one answer whatever is asked`, [...new Set(got.map(x => JSON.stringify(x)))].map(x => JSON.parse(x)), [RLS])
      const viaFn = []
      for (const t of targets) for (const amount of [1, 137.42, 137.43]) viaFn.push(JSON.stringify(whole(await rpc(who, t, S, 2, 3, amount))))
      eq(`M1: ${label}: and one by the function`, [...new Set(viaFn)].map(x => JSON.parse(x)[2]), ['not_allowed'])
    }
  }
  await probes()
  // anonymous: the database checks the row rule's own functions before any trigger, so this was never more than one answer; kept so it stays so
  eq('M1: a caller with no sign-in gets one answer', [...new Set([await direct('anon', S, S, 2, 3, 1), await direct('anon', S, S, 2, 3, 500), await direct('anon', FROZEN, FROZEN, 2, 3, 500)].map(x => JSON.stringify(whole(x))))].map(x => JSON.parse(x)), [['42501', 'permission denied for function is_trip_organizer', null, null]])
  eq('M1: somebody who may write lines, but in another name, learns nothing either', [
    whole(await as(P(1), `insert into settlement_carryovers(trip_id,source_trip_id,from_user_id,to_user_id,amount,currency,created_by) values ($1,$2,$3,$4,1,'GBP',$5)`, [T1, S, P(2), P(3), P(5)])),
    whole(await as(P(1), `insert into settlement_carryovers(trip_id,source_trip_id,from_user_id,to_user_id,amount,currency,created_by) values ($1,$2,$3,$4,500,'GBP',$5)`, [T1, S, P(2), P(3), P(5)]))], [RLS, RLS])
  eq('M1: nothing was written', await lines(), 0)

  // nothing is worked out before the refusal: with the position and the ledger broken, the answers are the same
  await d.exec('BEGIN'); await d.exec(`ALTER FUNCTION public.trip_ledger_minor(uuid) RENAME TO trip_ledger_minor_away`); await d.exec('COMMIT')
  await probes()
  await d.exec(`ALTER FUNCTION public.trip_ledger_minor_away(uuid) RENAME TO trip_ledger_minor`)

  // the callers who may: the same words as before, over and under, and an update changes nothing
  eq('M1: a permitted caller is still told it is too much', said(await direct(1, T1, S, 2, 3, 500)), 'carry_more_than_owed')
  eq('M1: and what is owed is taken', said(await direct(1, T1, S, 2, 3, 10)), 'ok')
  for (const [label, who] of [['a stranger', 9], ['a removed member', 4], ['a member', 5], ['another organiser', 6]]) {
    eq(`M1: ${label}: an update reaches no row`, whole(await as(P(who), `update settlement_carryovers set amount = 9999 where source_trip_id = $1`, [S])), ['ok', 0])
  }
  await probes()   // with a line in the table: still one answer
  eq('M1: the line is unchanged', (await own(`select amount::float a from settlement_carryovers`)).map(r => r.a), [10])
  await own(`delete from settlement_carryovers`)

  // ------------------------------------------------------------------------------------------------- S2: the frozen list
  const listed = async t => (await own(`select from_user_id f, to_user_id t, amount::float a from settlements where trip_id = $1 and status = 'suggested' order by 1, 2`, [t])).map(r => [r.f, r.t, r.a])
  {
    // 2 owes 1 fifty and 4 owes 3 fifty; the list: 2 pays 1, 4 pays 3. Carrying 2 to 3 leaves 1 owed by 4 with nobody listed
    const F = await mk([1, 2, 3, 4, 7]); await expense(F, 1, 50, 2); await expense(F, 3, 50, 4)
    await payment(F, 2, 1, 50, 'suggested'); await payment(F, 4, 3, 50, 'suggested'); await freeze(F)
    const G = await mk([7, 2, 3], { done: false }), B = await mk([1, 2, 3], { done: false })
    const before = await listed(F)
    eq('S2: somebody who does not organise that trip cannot clear its list', said(await rpc(7, G, F, 2, 3, 50)), 'not_allowed')
    eq('S2: ...and the list and the lines are as they were', [await listed(F), await lines()], [before, 0])
    // its organiser may, and nothing drops off the list: what was owed through the two people is now listed between the two who are left
    eq('S2: part of it, by its organiser', said(await rpc(1, B, F, 2, 3, 20)), 'ok')
    eq('S2: each is lowered and the rest is listed', await listed(F), [[P(2), P(1), 30], [P(4), P(1), 20], [P(4), P(3), 30]])
    await own(`delete from settlement_carryovers`); await own(`delete from settlements where trip_id = $1`, [F])
    await payment(F, 2, 1, 50, 'suggested'); await payment(F, 4, 3, 50, 'suggested')
    eq('S2: all of it, by the table', said(await direct(1, B, F, 2, 3, 50)), 'ok')
    eq('S2: who is still owed is paid by who still owes', await listed(F), [[P(4), P(1), 50]])
    await own(`delete from settlement_carryovers`)
  }
  {
    // the list's own pair: whole afterwards, but it changes the list, so it takes that trip's organiser
    const F = await mk([1, 2, 3, 4, 7]); await expense(F, 3, 50, 2); await expense(F, 3, 20, 4)
    await payment(F, 2, 3, 50, 'suggested'); await payment(F, 4, 3, 20, 'suggested'); await freeze(F)
    const G = await mk([7, 2, 3], { done: false }), B = await mk([1, 2, 3], { done: false })
    eq('S2: not an organiser there: the listed payment stands', [said(await rpc(7, G, F, 2, 3, 30)), await listed(F)], ['not_allowed', [[P(2), P(3), 50], [P(4), P(3), 20]]])
    eq('S2: nor by the table', said(await direct(7, G, F, 2, 3, 30)), 'not_allowed')
    eq('S2: its organiser: lowered to what is left', [said(await rpc(1, B, F, 2, 3, 30)), await listed(F)], ['ok', [[P(2), P(3), 20], [P(4), P(3), 20]]])
    eq('S2: and then gone', [said(await rpc(1, await mk([1, 4, 3], { done: false }), F, 4, 3, 20)), await listed(F)], ['ok', [[P(2), P(3), 20]]])
    await own(`delete from settlement_carryovers`)
  }
  {
    // no listed payment is touched: anybody who may carry still may
    const F = await mk([1, 2, 3, 7]); await expense(F, 3, 50, 2); await freeze(F)
    const G = await mk([7, 2, 3], { done: false })
    eq('S2: nothing listed, nothing to change', said(await rpc(7, G, F, 2, 3, 50)), 'ok')
    await own(`delete from settlement_carryovers`)
  }
  {
    // a listed penny the position still supports stays
    const F = await mk([1, 2, 3, 4]); await expense(F, 3, 50, 2); await expense(F, 3, 0.01, 4)
    await payment(F, 2, 3, 50, 'suggested'); await payment(F, 4, 3, 0.01, 'suggested'); await freeze(F)
    const B = await mk([1, 2, 3], { done: false })
    eq('S2: a listed penny that is still owed stays listed', [said(await rpc(1, B, F, 2, 3, 30)), await listed(F)], ['ok', [[P(2), P(3), 20], [P(4), P(3), 0.01]]])
    await own(`delete from settlement_carryovers`)
  }

  // ------------------------------------------------------------------------------------------------- held (money review S1)
  {
    // 2 owes 3 a hundred and says it is sent; 3 then says 40 was sent to 2, who has not confirmed it
    const F = await mk([1, 2, 3]); await expense(F, 3, 100, 2)
    await payment(F, 2, 3, 100, 'marked_paid'); const [back] = await payment(F, 3, 2, 40, 'marked_paid')
    const held = async () => (await as(P(2), `select my_pay_held($1) h`, [F])).rows?.[0]?.h
    const G = await mk([1, 2, 3], { done: false })
    eq('held: 2 owes only through what was sent to them', await held(), true)
    eq('held: and that is not carried', said(await rpc(1, G, F, 2, 3, 40)), 'carry_more_than_owed')
    eq('held: 2 confirms it', said(await as(P(2), `update settlements set status = 'confirmed' where id = $1 returning 1`, [back.id])), 'ok')
    eq('held: once 2 has confirmed it they owe it', await held(), false)
    eq('held: and it can be carried', said(await rpc(1, G, F, 2, 3, 40)), 'ok')
    eq('held: somebody who is not on the trip is told nothing is held', (await as(P(9), `select my_pay_held($1) h`, [F])).rows?.[0]?.h, false)
    await own(`delete from settlement_carryovers`)
  }
  // ------------------------------------------------------------------------------------------------- held and on hold payers may still record (review 181 ruling 1)
  // The database takes a payment from somebody the app would not ask to pay, and marks nothing: it is money already sent. Do not add a check here.
  {
    const record = (who, t, amount, to) => as(P(who), `select record_payment($1,$2,$3,null,$4) j`, [t, P(to), amount, crypto.randomUUID()])
    const row = async x => x.e ? said(x) : (await own(`select status, from_user_id::text f, amount::float a from settlements where id = $1`, [x.rows[0].j.id]))[0]
    // held: 2 owes only because 3 says 40 was sent to them
    const H = await mk([1, 2, 3], { done: false })
    await payment(H, 3, 2, 40, 'marked_paid')
    eq('record: the payer is held', (await as(P(2), `select my_pay_held($1) h`, [H])).rows?.[0]?.h, true)
    eq('record: a held payer’s payment is recorded, with no error', await row(await record(2, H, 40, 3)), { status: 'marked_paid', f: P(2), a: 40 })
    // on hold (only the app works that out): 2 owes 3, and 1 has written a payment to 3 down twice
    const Q = await mk([1, 2, 3], { done: false })
    await expense(Q, 3, 100, 2); await expense(Q, 3, 40, 1)
    await payment(Q, 1, 3, 40, 'marked_paid'); await payment(Q, 1, 3, 40, 'marked_paid')
    eq('record: an on-hold payer’s payment is recorded, with no error', await row(await record(2, Q, 100, 3)), { status: 'marked_paid', f: P(2), a: 100 })
  }
  // ------------------------------------------------------------------------------------------------- the same kind of leak in the deleted-account guard
  {
    const F = await mk([1, 2, 3]); await expense(F, 3, 137.42, 2)
    const [{ id: E }] = await own(`select id from expenses where trip_id = $1`, [F])
    await payment(F, 3, 1, 1, 'confirmed')
    await own(`update users set deleted_at = now() where id = $1`, [P(2)])
    const split = amount => as(P(9), `insert into expense_splits(expense_id,user_id,amount) values ($1,$2,$3)`, [E, P(2), amount])
    const paid = amount => as(P(9), `insert into settlements(trip_id,from_user_id,to_user_id,amount,currency,status,created_by) values ($1,$2,$3,$4,'GBP','marked_paid',$5)`, [F, P(2), P(3), amount, P(9)])
    for (const [table, probe] of [['expense_splits', split], ['settlements', paid]]) {
      const got = []
      for (const amount of [1, 137.42, 137.45, 9999]) got.push(JSON.stringify(whole(await probe(amount))))
      const theirs = table === 'settlements' ? 'Only organizers can record a payment directly' : `new row violates row-level security policy for table "${table}"`
      eq(`leak: a stranger writing ${table} for a deleted account learns no figure`, [...new Set(got)].map(x => JSON.parse(x)), [['42501', theirs, null, null]])
    }
    eq('leak: somebody on the trip is still told why', said(await as(P(1), `insert into expense_splits(expense_id,user_id,amount) values ($1,$2,500)`, [E, P(2)])), 'account_deleted')
    await own(`update users set deleted_at = null where id = $1`, [P(2)])
  }
  await d.close?.()
}
