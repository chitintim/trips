// ======================================================================================================================================
// MONEY UX (20261222180000, work package W5-B): record_payment, delete_recorded_payment, the hand-recorded-payment guard, restore_expense and the richer delete history.
// Runs on the shared database AFTER the wave-1 migrations B, C, H, E (parts above) and BEFORE the combined-state part, which re-applies the ledger migration (D) on top.
// So D is applied here first (it is re-runnable), because record_payment reads trip_ledger_minor and the freeze rule it must not double count.
// ======================================================================================================================================
{
  const MIGX = M + '20261222180000_money_ux.sql'
  const ow = async (sql, params) => { await jwt(null); return (await db.query(sql, params)).rows }
  const ow1 = async (sql, params) => (await ow(sql, params))[0]
  const TA = '10000000-0000-0000-0000-0000000095a1'   // record / delete scenarios: U1 organiser, U2, U3, U4 participants, U28 inactive; U9 outsider
  const TB = '10000000-0000-0000-0000-0000000095a2'   // freeze interplay
  const TC = '10000000-0000-0000-0000-0000000095a3'   // restore scenarios
  const cid = n => `95a00000-0000-0000-0000-${String(n).padStart(12, '0')}`
  const eid = n => `95e00000-0000-0000-0000-${String(n).padStart(12, '0')}`
  const REC = (u, trip, to, amt, c, extra = {}) => call(u, `select record_payment($1::uuid,$2::uuid,$3::numeric,$4::text,$5::uuid,$6::uuid,$7::text,$8::date,$9::boolean) j`,
    [trip, U(to), amt, extra.note ?? null, c, extra.from ? U(extra.from) : null, extra.method ?? null, extra.on ?? null, extra.over ?? false])
  const DEL = (u, sid) => call(u, `select delete_recorded_payment($1) j`, [sid])
  const RESTORE = (u, e) => call(u, `select restore_expense($1) j`, [e])
  const hint = x => x.e?.hint
  const net = async (trip, u) => Number((await ow1(`select coalesce(sum(net_minor),0)::text n from trip_ledger_minor($1) where user_id=$2`, [trip, U(u)])).n)
  const privs = async f => ow1(`select has_function_privilege('anon',$1,'EXECUTE') a, has_function_privilege('authenticated',$1,'EXECUTE') u, has_function_privilege('service_role',$1,'EXECUTE') s, has_function_privilege('public',$1,'EXECUTE') p`, ['public.' + f])

  // ---- D first (the migration reads trip_ledger_minor), then pre-flight fails loudly on the wrong state
  await jwt(null); await db.exec(fs.readFileSync(M + '20261221130000_ledger_v2.sql', 'utf8'))
  const bad = async (label, setup, want, undo) => {
    await db.exec(setup)
    let msg = null
    try { await db.exec(fs.readFileSync(MIGX, 'utf8')) } catch (e) { msg = e.message }
    await db.exec(undo)
    ok(label, !!msg && msg.includes(want), msg)
  }
  await bad('pre-flight: expense_history missing -> clear failure', 'ALTER TABLE expense_history RENAME TO eh_x', 'expense_history', 'ALTER TABLE eh_x RENAME TO expense_history')
  await bad('pre-flight: trip_ledger_minor missing -> clear failure', 'ALTER FUNCTION trip_ledger_minor(uuid) RENAME TO tlm_x', 'trip_ledger_minor', 'ALTER FUNCTION tlm_x(uuid) RENAME TO trip_ledger_minor')
  await bad('pre-flight: record_payment taken with another signature -> clear failure', 'CREATE FUNCTION record_payment(x int) RETURNS int LANGUAGE sql AS $$ select 1 $$', 'another signature', 'DROP FUNCTION record_payment(int)')

  // ---- apply, and apply again: nothing changes
  const snapFn = async () => ow(`select proname, pg_get_function_identity_arguments(oid) a, md5(prosrc) m, prosecdef s, proconfig::text c, proacl::text acl from pg_proc where pronamespace='public'::regnamespace order by 1,2`)
  const snapMisc = async () => ({
    pol: await ow(`select tablename, policyname, cmd, qual, with_check from pg_policies where schemaname='public' order by 1,2`),
    trg: await ow(`select tgrelid::regclass::text t, tgname, tgenabled from pg_trigger where not tgisinternal order by 1,2`),
    idx: await ow(`select indexname from pg_indexes where schemaname='public' order by 1`),
  })
  const polBefore = await ow(`select tablename, policyname, cmd, qual, with_check from pg_policies where tablename in ('settlements','expenses','expense_splits') order by 1,2`)
  await jwt(null); await db.exec(fs.readFileSync(MIGX, 'utf8'))
  const a1 = [await snapFn(), JSON.stringify(await snapMisc())]
  await jwt(null); await db.exec(fs.readFileSync(MIGX, 'utf8'))
  eq('second apply: functions identical (bodies, security, search_path, ACLs)', await snapFn(), a1[0])
  eq('second apply: policies, triggers, indexes identical', JSON.stringify(await snapMisc()), a1[1])
  eq('the policies on settlements / expenses / expense_splits are NOT changed (old clients keep working)', await ow(`select tablename, policyname, cmd, qual, with_check from pg_policies where tablename in ('settlements','expenses','expense_splits') order by 1,2`), polBefore)
  ok('the new columns exist, defaulted', !!(await ow1(`select 1 x from information_schema.columns where table_name='settlements' and column_name='recorded_adhoc' and column_default='false'`)) && !!(await ow1(`select 1 x from information_schema.columns where table_name='settlements' and column_name='client_id'`)))

  // ---- grants
  for (const f of ['record_payment(uuid,uuid,numeric,text,uuid,uuid,text,date,boolean)', 'delete_recorded_payment(uuid)', 'restore_expense(uuid)'])
    eq(`privileges: ${f.split('(')[0]} is for signed-in people and the service, not anon / PUBLIC`, await privs(f), { a: false, u: true, s: true, p: false })
  eq('privileges: the two guard functions are not callable through the API', [(await privs('guard_recorded_payment()')).u, (await privs('guard_settlement_insert()')).u, (await privs('log_expense_change()')).u], [false, false, false])
  await fails('signed-out cannot record a payment', 'anon', `select record_payment($1,$2,5,null,$3) j`, [TA, U(2), cid(900)], { code: '42501' })

  // ---- fixtures: TA (GBP). U2 paid 30 for U2, U3, U4: U3 and U4 each owe U2 10.00
  await jwt(null)
  for (const [t, base] of [[TA, 'GBP'], [TB, 'GBP'], [TC, 'GBP']]) await db.query(`insert into trips(id,created_by,base_currency, location) values ($1,$2,$3, 'nowhere')`, [t, U(11), base])
  for (const t of [TA, TB, TC]) for (const [u, role, active] of [[1, 'organizer', true], [2, 'participant', true], [3, 'participant', true], [4, 'participant', true]]) await db.query(`insert into trip_participants(trip_id,user_id,role,active) values ($1,$2,$3,$4)`, [t, U(u), role, active])
  await db.query(`insert into trip_participants(trip_id,user_id,role,active) values ($1,$2,'participant',false)`, [TA, U(28)])
  const dinner = async (trip, e) => {
    await db.query(`insert into expenses(id,trip_id,paid_by,amount,currency,description) values ($1,$2,$3,30,'GBP','Dinner')`, [e, trip, U(2)])
    await db.query(`insert into expense_splits(expense_id,user_id,amount) values ($1,$2,10),($1,$3,10),($1,$4,10)`, [e, U(2), U(3), U(4)])
  }
  await dinner(TA, eid(1)); await dinner(TB, eid(2)); await dinner(TC, eid(3))
  eq('fixture: U3 owes 10.00 (ledger, minor units)', await net(TA, 3), -1000)

  // ---- the payer records
  let paidId
  {
    const r = await REC(3, TA, 2, 10, cid(1), { note: 'cash at dinner', method: 'Cash', on: '2026-12-20' })
    ok('payer records: ok', !r.e && r.r.j.status === 'marked_paid' && r.r.j.replayed === false && r.r.j.owes_minor === 1000, r.e?.message)
    paidId = r.r.j.id
    const row = await ow1(`select status, currency, recorded_adhoc, created_by::text cb, from_user_id::text f, to_user_id::text t, amount::float a, payment_method, notes, settled_at::text s, client_id::text c from settlements where id=$1`, [paidId])
    eq('the row: marked paid, trip currency, flagged as hand-recorded, with the details', [row.status, row.currency, row.recorded_adhoc, row.cb, row.f, row.t, row.a, row.payment_method, row.notes, row.c], ['marked_paid', 'GBP', true, U(3), U(3), U(2), 10, 'Cash', 'cash at dinner', cid(1)])
    ok('... dated on the day given (noon UTC)', row.s.startsWith('2026-12-20 12:00:00'), row.s)
    eq('a payment waiting for confirmation does not move the confirmed ledger', await net(TA, 3), -1000)
    const again = await REC(3, TA, 2, 10, cid(1))
    ok('the same request again (double tap): the first row comes back, nothing new', !again.e && again.r.j.replayed === true && again.r.j.id === paidId, again.e?.message)
    eq('... still one row', (await ow1(`select count(*)::int n from settlements where trip_id=$1`, [TA])).n, 1)
    const other = await REC(4, TA, 2, 10, cid(1))
    eq('somebody else cannot take over that id', [hint(other), other.e?.code], ['client_id_taken', '23505'])
    eq('the activity feed says it (existing verb)', await ow(`select verb, (metadata->>'recorded_by_hand') h from activity_feed where trip_id=$1 and entity->>'id'=$2`, [TA, paidId]), [{ verb: 'settlement_marked_paid', h: 'true' }])
  }

  // ---- the receiver confirms through the EXISTING route (no change to that flow)
  {
    const c = await call(2, `update settlements set status='confirmed' where id=$1 and status='marked_paid' returning status`, [paidId])
    eq('the receiver confirms a hand-recorded payment as any other', c.r?.status, 'confirmed')
    eq('now the ledger counts it once: U3 is square, U2 is still owed 10 by U4', [await net(TA, 3), await net(TA, 2)], [0, 1000])
    const d = await call(3, `update settlements set status='suggested' where id=$1 returning id`, [paidId])
    eq('a confirmed hand-recorded payment cannot be sent back to suggested', d.e?.hint, 'recorded_payment')
  }

  // ---- the payee records ("Sam paid me")
  {
    const r = await REC(2, TA, 2, 10, cid(2), { from: 4 })   // p_to_user = U2 (the caller), p_from_user = U4
    ok('payee records: ok, confirmed straight away', !r.e && r.r.j.status === 'confirmed' && r.r.j.from_user_id === U(4), r.e?.message)
    eq('U4 is now square and U2 is paid in full', [await net(TA, 4), await net(TA, 2)], [0, 0])
    eq('the feed says "confirmed a payment"', (await ow(`select verb from activity_feed where trip_id=$1 and entity->>'id'=$2`, [TA, r.r.j.id])).map(x => x.verb), ['settlement_confirmed'])
    // a payee who records for themselves cannot be tricked into recording for someone else's payment
    const x = await REC(1, TA, 2, 5, cid(3), { from: 3 })
    eq('an organiser who is neither payer nor payee cannot record it for them', [hint(x), x.e?.code], ['not_party', '42501'])
  }

  // ---- validation
  {
    const n = x => cid(100 + x)
    eq('an outsider cannot record', hint(await REC(9, TA, 2, 5, n(1))), 'not_member')
    eq('the other person must be on the trip', hint(await REC(3, TA, 9, 5, n(2))), 'not_member')
    eq('not to yourself', (await REC(3, TA, 3, 5, n(3))).e?.code, '22023')
    eq('amount zero', hint(await REC(3, TA, 2, 0, n(4))), 'amount')
    eq('amount negative', hint(await REC(3, TA, 2, -4, n(5))), 'amount')
    eq('too many decimals for GBP', hint(await REC(3, TA, 2, 5.005, n(6))), 'amount')
    eq('1e9 is too much', hint(await REC(3, TA, 2, 1000000000, n(7))), 'amount')
    eq('dated well into the future', hint(await REC(3, TA, 2, 5, n(8), { on: '2099-01-01' })), 'date')
    eq('nothing was written by the refusals', (await ow1(`select count(*)::int n from settlements where trip_id=$1`, [TA])).n, 2)
    const old = await call(3, `insert into settlements(trip_id,from_user_id,to_user_id,amount,currency,status,created_by,settled_at) values ($1,$2,$3,5,'GBP','marked_paid',$2,now()) returning id`, [TA, U(3), U(2)])
    ok('a plain member still cannot insert a settlement directly (the old rule stands)', !!old.e && /organizers/i.test(old.e.message), old.e?.message)
    const flag = await call(3, `insert into settlements(trip_id,from_user_id,to_user_id,amount,currency,status,created_by,settled_at,recorded_adhoc) values ($1,$2,$3,5,'GBP','marked_paid',$2,now(),true) returning id`, [TA, U(3), U(2)])
    ok('... and cannot get round it by claiming the new flag', !!flag.e, flag.e?.message)
  }

  // ---- the "more than you owe" warning is a warning, not a wall
  {
    // TA: U3 and U4 are square. Anything is more than they owe.
    const w = await REC(3, TA, 2, 5, cid(20))
    eq('a payment when you owe nothing: warned with the figures', [hint(w), JSON.parse(w.e?.details ?? w.e?.detail ?? '{}').owes_minor, JSON.parse(w.e?.details ?? w.e?.detail ?? '{}').amount_minor], ['over_debt', 0, 500])
    ok('... nothing written', (await ow1(`select count(*)::int n from settlements where client_id=$1`, [cid(20)])).n === 0)
    const go = await REC(3, TA, 2, 5, cid(20), { over: true })
    ok('"record it anyway" records it', !go.e && go.r.j.status === 'marked_paid', go.e?.message)
    // TB: U3 owes 10.00; the cap is 11.00
    eq('a pound over (10% of 10) is fine: 11.00', (await REC(3, TB, 2, 11, cid(21))).e?.message, undefined)
    await ow(`delete from settlements where trip_id=$1`, [TB])
    eq('one penny more than 11.00 is warned', hint(await REC(3, TB, 2, 11.01, cid(22))), 'over_debt')
    ok('a payment already sent and waiting counts: after 6.00 the cap is 4.40', !(await REC(3, TB, 2, 6, cid(23))).e && hint(await REC(3, TB, 2, 4.41, cid(24))) === 'over_debt')
    await ow(`delete from settlements where trip_id=$1`, [TB])
  }

  // ---- interplay with freezing (TB): recorded payments reduce what the freeze suggests, and are never counted twice
  {
    const r = await REC(3, TB, 2, 10, cid(30))
    const rid = r.r.j.id
    const snap = JSON.stringify({ transactions: [], balances: [], created_at: '2026-12-21T00:00:00Z' })
    const FREEZE = (sugg, known) => call(1, `select freeze_settlements($1,$2::jsonb,$3::jsonb,$4::uuid[]) j`, [TB, snap, JSON.stringify(sugg), known])
    const dbl = await FREEZE([{ from: U(3), to: U(2), amount: 10, currency: 'GBP' }, { from: U(4), to: U(2), amount: 10, currency: 'GBP' }], [rid])
    eq('a freeze that ignores the recorded payment would count it twice: refused', [hint(dbl)], ['stale_ledger'])
    const blind = await FREEZE([{ from: U(4), to: U(2), amount: 10, currency: 'GBP' }], [])
    eq('a freeze that has not seen the payment is told it is stale', hint(blind), 'stale')
    const good = await FREEZE([{ from: U(4), to: U(2), amount: 10, currency: 'GBP' }], [rid])
    ok('a freeze that subtracts it suggests only what is left', !good.e && good.r.j.inserted === 1, good.e?.message)
    ok('the recorded payment survived the freeze (only suggestions are replaced)', (await ow1(`select count(*)::int n from settlements where id=$1 and status='marked_paid'`, [rid])).n === 1)
    // frozen: recording is refused, deleting too
    eq('while frozen, recording a payment says so', hint(await REC(4, TB, 2, 10, cid(31))), 'frozen')
    eq('while frozen, removing a recorded payment says so', hint(await DEL(3, rid)), 'frozen')
    // unfreeze, then it can go
    const un = await call(1, `select unfreeze_settlements($1) j`, [TB])
    ok('unfreeze', !un.e, un.e?.message)
    ok('the recorded payment is still there after unfreezing', (await ow1(`select count(*)::int n from settlements where id=$1`, [rid])).n === 1)
  }

  // ---- removing a hand-recorded payment
  {
    const r = await REC(3, TA, 4, 3, cid(40), { over: true })
    const sid = r.r.j.id
    eq('a bystander cannot remove it', hint(await DEL(2, sid)), 'not_allowed')
    const bye = await DEL(3, sid)
    ok('the payer can take it back', !bye.e && bye.r.j.removed === true, bye.e?.message)
    ok('... it is gone', (await ow1(`select count(*)::int n from settlements where id=$1`, [sid])).n === 0)
    const again = await DEL(3, sid)
    ok('removing it again is a calm no-op', !again.e && again.r.j.removed === false && again.r.j.already === true, again.e?.message)
    eq('the feed says it', await ow(`select verb, (metadata->>'removed_recorded_payment') x from activity_feed where trip_id=$1 and entity->>'id'=$2 and verb='settlement_retracted'`, [TA, sid]), [{ verb: 'settlement_retracted', x: 'true' }])
    // the receiver's own record (confirmed). This is the body of 20261222180000: 20261230140000 (part 98zzz9_25) lets the receiver remove it at any time, and not the payer
    const c = await REC(2, TA, 2, 2, cid(41), { from: 3, over: true })
    eq('the person who recorded a confirmed payment can remove it within 24 hours', (await DEL(2, c.r.j.id)).r?.j.removed, true)
    const c2 = await REC(2, TA, 2, 2, cid(42), { from: 3, over: true })
    await ow(`alter table settlements disable trigger user`); await ow(`update settlements set created_at = now() - interval '2 days' where id=$1`, [c2.r.j.id]); await ow(`alter table settlements enable trigger user`)
    eq('... not after that', hint(await DEL(2, c2.r.j.id)), 'not_allowed')
    eq('an organiser can, any time before a freeze', (await DEL(1, c2.r.j.id)).r?.j.removed, true)
    // a payment that came from the suggested list is not this function's business
    const sug = await ow1(`insert into settlements(trip_id,from_user_id,to_user_id,amount,currency,status,created_by,settled_at) values ($1,$2,$3,5,'GBP','marked_paid',$2,now()) returning id::text`, [TA, U(3), U(2)])
    eq('a payment from the suggested list cannot be removed this way', hint(await DEL(1, sug.id)), 'not_recorded')
    // the old retract still works for suggested-list payments, and is refused for hand-recorded ones
    const h = await REC(3, TA, 4, 1, cid(43), { over: true })
    const retract = await call(3, `update settlements set status='suggested' where id=$1 returning id`, [h.r.j.id])
    eq('a payer cannot "take back" a hand-recorded payment into a suggestion', [!!retract.e, retract.e?.hint], [true, 'recorded_payment'])
    const retractOld = await call(3, `update settlements set status='suggested' where id=$1 returning id`, [sug.id])
    ok('the old take-back of a suggested-list payment still works', !retractOld.e && retractOld.r?.id === sug.id, retractOld.e?.message)
    const flip = await call(3, `update settlements set recorded_adhoc=false where id=$1 returning id`, [h.r.j.id])
    eq('nobody can switch the flag off', [!!flip.e, flip.e?.hint], [true, 'recorded_payment'])
    const dispute = await call(4, `update settlements set receipt_disputed_at=now() where id=$1 and status='marked_paid' returning id`, [h.r.j.id])
    ok('the receiver can still say "it has not arrived" on a hand-recorded payment', !dispute.e && dispute.r?.id === h.r.j.id, dispute.e?.message)
  }

  // ---- restore a deleted expense (TC)
  {
    const net3 = async () => [await net(TC, 2), await net(TC, 3), await net(TC, 4)]
    const before = await net3()
    eq('fixture: U2 is owed 20.00 by the other two', before, [2000, -1000, -1000])
    const del = await call(1, `delete from expenses where id=$1 returning id`, [eid(3)])
    ok('an organiser deletes the expense', !del.e && del.r?.id === eid(3), del.e?.message)
    eq('the ledger no longer counts it', await net3(), [0, 0, 0])
    const h = await ow1(`select action, jsonb_array_length(before->'splits') sp, before ? 'line_items' li, before ? 'claims' cl from expense_history where expense_id=$1 and action='delete'`, [eid(3)])
    eq('the delete history row keeps splits, items and claims', [h.action, h.sp, h.li, h.cl], ['delete', 3, true, true])
    eq('a plain member who is not the payer cannot restore it', hint(await RESTORE(4, eid(3))), 'not_allowed')
    eq('an outsider cannot', hint(await RESTORE(9, eid(3))), 'not_allowed')
    eq('nothing to restore for an unknown expense', hint(await RESTORE(1, eid(99))), 'nothing_to_restore')
    // frozen: never silently
    await ow(`update trips set settlement_snapshot='{"transactions":[]}' where id=$1`, [TC])
    eq('a frozen trip refuses, saying why', hint(await RESTORE(1, eid(3))), 'frozen')
    ok('... and nothing came back', (await ow1(`select count(*)::int n from expenses where id=$1`, [eid(3)])).n === 0)
    await ow(`update trips set settlement_snapshot=null where id=$1`, [TC])
    // expiry
    await ow(`update expense_history set at = now() - interval '31 days' where expense_id=$1 and action='delete'`, [eid(3)])
    eq('after 30 days it can no longer be restored', hint(await RESTORE(1, eid(3))), 'expired')
    await ow(`update expense_history set at = now() - interval '1 hour' where expense_id=$1 and action='delete'`, [eid(3)])
    // the payer restores
    const r = await RESTORE(2, eid(3))
    ok('the payer restores it', !r.e && r.r.j.restored === true && r.r.j.already === false, r.e?.message)
    eq('the ledger is exactly what it was', await net3(), before)
    eq('same id, same splits', await ow(`select user_id::text u, amount::float a from expense_splits where expense_id=$1 order by user_id`, [eid(3)]), [{ u: U(2), a: 10 }, { u: U(3), a: 10 }, { u: U(4), a: 10 }])
    const again = await RESTORE(2, eid(3))
    ok('a second tap (or another tab) is a calm no-op', !again.e && again.r.j.already === true, again.e?.message)
    eq('history shows create, delete, create', (await ow(`select action from expense_history where expense_id=$1`, [eid(3)])).map(x => x.action).sort(), ['create', 'create', 'delete'])
    // the person who deleted can restore even if they are not payer / organiser
    await call(2, `delete from expenses where id=$1`, [eid(3)])
    eq('the payer deletes own expense (policy unchanged); the deleter can restore', (await RESTORE(2, eid(3))).r?.j.restored, true)

    // an itemised receipt: items and claims come back too, and so does its ledger
    const E = eid(4)
    await ow(`insert into expenses(id,trip_id,paid_by,amount,currency,description,ai_parsed,status) values ($1,$2,$3,30,'GBP','Receipt',true,'pending_allocation')`, [E, TC, U(2)])
    await ow(`insert into expense_line_items(id,expense_id,name_original,quantity,unit_price,subtotal,total_amount,line_number) values ($1,$2,'Pasta',1,20,20,20,1),($3,$2,'Wine',1,10,10,10,2)`, ['95f00000-0000-0000-0000-000000000001', E, '95f00000-0000-0000-0000-000000000002'])
    await ow(`insert into expense_item_claims(line_item_id,user_id,expense_id,quantity_claimed,amount_owed) values ($1,$2,$3,1,20),($4,$5,$3,1,10)`, ['95f00000-0000-0000-0000-000000000001', U(3), E, '95f00000-0000-0000-0000-000000000002', U(4)])
    const netsBefore = await net3()
    await call(1, `delete from expenses where id=$1`, [E])
    eq('deleting the receipt takes its items and claims with it', [(await ow1(`select count(*)::int n from expense_line_items where expense_id=$1`, [E])).n, (await ow1(`select count(*)::int n from expense_item_claims where expense_id=$1`, [E])).n], [0, 0])
    const rr = await RESTORE(1, E)
    ok('an organiser restores the receipt', !rr.e && rr.r.j.restored === true, rr.e?.message)
    eq('its items and claims are back, with the same ids', [(await ow1(`select count(*)::int n from expense_line_items where expense_id=$1`, [E])).n, (await ow1(`select count(*)::int n from expense_item_claims where expense_id=$1`, [E])).n, (await ow1(`select id::text i from expense_line_items where expense_id=$1 and line_number=1`, [E])).i], [2, 2, '95f00000-0000-0000-0000-000000000001'])
    eq('the ledger is what it was before the delete', await net3(), netsBefore)
    // a receipt deleted before undo existed (no items kept) is refused plainly
    await call(1, `delete from expenses where id=$1`, [E])
    await ow(`update expense_history set before = before - 'line_items' - 'claims' where expense_id=$1 and action='delete'`, [E])
    eq('an old receipt delete (no items kept) cannot be restored', hint(await RESTORE(1, E)), 'too_old')
    // a person who no longer exists
    const E2 = eid(5)
    await ow(`insert into expenses(id,trip_id,paid_by,amount,currency,description) values ($1,$2,$3,10,'GBP','Gone')`, [E2, TC, U(2)])
    await call(1, `delete from expenses where id=$1`, [E2])
    await ow(`update expense_history set before = jsonb_set(before, '{paid_by}', '"99999999-9999-4999-8999-999999999999"') where expense_id=$1 and action='delete'`, [E2])
    eq('a payer who no longer exists is refused plainly', hint(await RESTORE(1, E2)), 'person_gone')

    // H2: a delete made by the system (SQL editor, service role) records no actor; NULL must not read as "yes"
    const E3 = eid(6)
    await dinner(TC, E3)
    await ow(`delete from expenses where id=$1`, [E3])
    eq('system delete: the history row has no actor', (await ow1(`select actor from expense_history where expense_id=$1 and action='delete'`, [E3])).actor, null)
    eq('system delete: a bystander (not payer, not organiser) cannot restore it', hint(await RESTORE(4, E3)), 'not_allowed')
    eq('... nor can an outsider', hint(await RESTORE(9, E3)), 'not_allowed')
    eq('... nothing came back', (await ow1(`select count(*)::int n from expenses where id=$1`, [E3])).n, 0)
    // M1: somebody on it is removed after the delete: refused with a plain message, for the payer, a split person and an organiser alike
    await ow(`update trip_participants set active=false where trip_id=$1 and user_id=$2`, [TC, U(3)])
    const gone = await RESTORE(1, E3)
    eq('a removed person in the split: refused (person_gone)', hint(gone), 'person_gone')
    ok('... saying why in plain words', /no longer on the trip/.test(gone.e?.message ?? ''), gone.e?.message)
    eq('... nothing came back, nobody owes anything new', [(await ow1(`select count(*)::int n from expenses where id=$1`, [E3])).n, (await ow1(`select count(*)::int n from expense_splits where expense_id=$1`, [E3])).n], [0, 0])
    await ow(`update trip_participants set active=true where trip_id=$1 and user_id=$2`, [TC, U(3)])
    await ow(`update trip_participants set active=false where trip_id=$1 and user_id=$2`, [TC, U(2)])
    eq('a removed payer: refused', hint(await RESTORE(1, E3)), 'person_gone')
    await ow(`update trip_participants set active=true where trip_id=$1 and user_id=$2`, [TC, U(2)])
    eq('everyone back on the trip: it restores', (await RESTORE(1, E3)).r?.j.restored, true)

    // L4: the claim-page answers and the booking's link back come back too
    const E4 = eid(7), BK = eid(70)
    await ow(`insert into expenses(id,trip_id,paid_by,amount,currency,description,ai_parsed,status) values ($1,$2,$3,30,'GBP','Booked receipt',true,'pending_allocation')`, [E4, TC, U(2)])
    await ow(`insert into expense_line_items(id,expense_id,name_original,quantity,unit_price,subtotal,total_amount,line_number) values ($1,$2,'Room',1,30,30,30,1)`, ['95f00000-0000-0000-0000-000000000011', E4])
    await ow(`insert into expense_item_claims(line_item_id,user_id,expense_id,quantity_claimed,amount_owed) values ($1,$2,$3,1,30)`, ['95f00000-0000-0000-0000-000000000011', U(3), E4])
    await ow(`insert into expense_claim_responses(expense_id,user_id,response) values ($1,$2,'done')`, [E4, U(3)])
    await ow(`insert into bookings(id,trip_id,title,expense_id,booked_by) values ($1,$2,'Hotel',$3,$4)`, [BK, TC, E4, U(1)])
    await call(1, `delete from expenses where id=$1`, [E4])
    eq('deleting it unlinks the booking', (await ow1(`select expense_id from bookings where id=$1`, [BK])).expense_id, null)
    eq('restore', (await RESTORE(1, E4)).r?.j.restored, true)
    eq('the booking points at the expense again', (await ow1(`select expense_id::text e from bookings where id=$1`, [BK])).e, E4)
    eq('and the answer on the claim page is back', (await ow(`select response from expense_claim_responses where expense_id=$1`, [E4])).map(x => x.response), ['done'])
    // a booking that has been given another expense meanwhile is left alone
    await call(1, `delete from expenses where id=$1`, [E4])
    await ow(`update bookings set expense_id=$2 where id=$1`, [BK, E3])
    eq('restore again', (await RESTORE(1, E4)).r?.j.restored, true)
    eq('a booking re-linked meanwhile keeps its new expense', (await ow1(`select expense_id::text e from bookings where id=$1`, [BK])).e, E3)
  }

  // ---- L5: record_payment never rounds silently and says the truth about big amounts (settlements.amount is numeric(10,2) on live)
  {
    await ow(`alter table settlements alter column amount type numeric(10,2)`)
    const big = await REC(3, TA, 2, 100000000, cid(60), { over: true })
    eq('100,000,000 is refused as too large', [hint(big), /too large/.test(big.e?.message ?? '')], ['amount', true])
    ok('99,999,999.99 is accepted', !(await REC(3, TA, 2, 99999999.99, cid(61), { over: true })).e)
    await ow(`delete from settlements where client_id=$1`, [cid(61)])
    await ow(`update trips set base_currency='KWD' where id=$1`, [TA])
    const fine = await REC(3, TA, 2, 1.125, cid(62), { over: true })
    eq('a 3-decimal amount is refused rather than rounded', [hint(fine), (await ow1(`select count(*)::int n from settlements where client_id=$1`, [cid(62)])).n], ['amount', 0])
    await ow(`update trips set base_currency='GBP' where id=$1`, [TA])
  }

  // ---- the creator of an expense is not readable by id (wave-1 helpers narrowed)
  {
    eq('_expense_creator is for the service and definer functions only', await privs('_expense_creator(uuid)'), { a: false, u: false, s: true, p: false })
    await fails('a signed-in person cannot ask who added an expense', 3, `select _expense_creator($1)`, [eid(3)], { code: '42501' })
    eq('asking _expense_may_change_payer about yourself still works', (await call(2, `select _expense_may_change_payer($1,$2) c`, [eid(3), U(2)])).r.c, true)
    eq('... asking about somebody else answers no (it gave the same information away)', (await call(3, `select _expense_may_change_payer($1,$2) c`, [eid(3), U(2)])).r.c, false)
    const sv = await call(1, `select save_expense($1::jsonb, null, $2::uuid, (select updated_at from expenses where id=$2::uuid)) j`, [JSON.stringify({ trip_id: TC, paid_by: U(3), amount: 30, currency: 'GBP', description: 'Dinner' }), eid(3)])
    ok('save_expense still lets an organiser change who paid', !sv.e, sv.e?.message)
    const direct = await call(4, `update expenses set paid_by=$2 where id=$1 returning id`, [eid(3), U(4)])
    ok('a bystander still cannot change who paid by a direct write', !!direct.e || !direct.r, direct.r)
  }

}
