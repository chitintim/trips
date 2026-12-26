// ======================================================================================================================================
// ROUND 3 MONEY REVIEW, the server's part (20261224140000, with the checks added to 20261223150000).
//   M2: a three-decimal currency cannot be a trip's currency; a trip that has one all the same takes no payment, freeze or carried balance. Exponents 0, 2 and 3.
//   S1: a debt carried into another trip is no longer owed on the trip it came from (ledger, record_payment, freeze, leaving, removal all ask the same ledger).
// ======================================================================================================================================
{
  const live = await import('../../lib/liveDb.mjs')
  const { HOTFIX_AT } = await import('../../lib/hotfixAt.mjs')
  const read = f => fs.readFileSync(path.join(ROOT, 'supabase', f), 'utf8')
  const { db: d, problems } = await live.buildLiveDb()
  eq('money: the live-shaped database builds', problems, [])
  const reset = () => d.exec('RESET ROLE; SET search_path = public, extensions')
  const apply = async sql => { try { await d.exec(`BEGIN; SET LOCAL money_lockdown.rehearsal = 'on';\n${sql}\n;COMMIT;`); await reset(); return null } catch (e) { await d.exec('ROLLBACK').catch(() => {}); await reset(); return e.message } }
  const claims = async uid => {
    const c = uid ? { sub: uid, role: 'authenticated' } : null
    await d.query(`select set_config('request.jwt.claims', $1, false), set_config('request.jwt.claim.sub', $2, false), set_config('request.jwt.claim.role', $3, false)`, [c ? JSON.stringify(c) : '', uid ?? '', c?.role ?? ''])
  }
  const own = async (sql, p) => { await reset(); await claims(null); return (await d.query(sql, p)).rows }
  const as = async (uid, sql, p) => {
    await reset(); await claims(uid); await d.exec('SET ROLE authenticated')
    try { const r = await d.query(sql, p); return { r: r.rows[0], rows: r.rows, n: r.affectedRows ?? r.rows.length } } catch (e) { return { e } } finally { await reset(); await claims(null) }
  }
  const said = x => x.e ? (x.e.hint || x.e.code) : 'ok'
  const P = n => U(200 + n)
  const ORG = P(1)
  const MIG = '20261224140000_carried_debts_and_three_decimals.sql'
  const exists = fs.existsSync(path.join(ROOT, 'supabase/migrations', MIG))
  for (const f of live.migrations().filter(f => f.slice(0, 14) > live.LIVE_NEWEST && !f.includes('lockdown') && f !== MIG)) eq(`money: ${f} applies`, await apply((f.startsWith('20261224130000') ? HOTFIX_AT : '') + read('migrations/' + f)), null)

  // a trip in a three-decimal currency made BEFORE the rule (none exists in production)
  let seq = 0
  const mk = async (cur, people = [2, 3], { by = ORG, done = false } = {}) => {
    const id = `10000000-0000-0000-0000-0000022${String(++seq).padStart(5, '0')}`
    await own(`insert into trips(id,name,location,created_by,base_currency,start_date,end_date,status) values ($1,'money','x',$2,$3,current_date-10,current_date-7,$4)`, [id, by, cur, done ? 'trip_completed' : 'trip_ongoing'])
    await own(`insert into trip_participants(trip_id,user_id,role) values ($1,$2,'organizer') on conflict (trip_id,user_id) do update set role='organizer'`, [id, by])
    for (const n of people) await own(`insert into trip_participants(trip_id,user_id) values ($1,$2) on conflict do nothing`, [id, P(n)])
    return id
  }
  const oldKwd = await mk('KWD')
  if (exists) eq(`money: ${MIG} applies`, await apply(read('migrations/' + MIG)), null)
  if (exists) eq(`money: ${MIG} applies again`, await apply(read('migrations/' + MIG)), null)

  // ------------------------------------------------------------------------------------------------- M2
  const create = (cur, id) => as(ORG, `select create_trip_v2($1::jsonb, null, $2) j`, [JSON.stringify({ name: 't', location: 'x', start_date: `${NEXT_YEAR}-05-01`, end_date: `${NEXT_YEAR}-05-04`, ...(cur ? { base_currency: cur } : {}) }), id])
  for (const cur of ['BHD', 'IQD', 'JOD', 'KWD', 'LYD', 'OMR', 'TND']) {
    eq(`M2: ${cur} is refused on a direct insert`, said(await as(ORG, `insert into trips(name,location,created_by,base_currency,start_date,end_date) values ('t','x',$1,$2,current_date+1,current_date+2)`, [ORG, cur])), 'three_decimal_base')
    const t = await mk('GBP')
    eq(`M2: ${cur} is refused when the currency is changed`, said(await as(ORG, `update trips set base_currency = $2 where id = $1 returning 1`, [t, cur])), 'three_decimal_base')
    eq(`M2: and by the database's owner too (no way round)`, said(await own(`update trips set base_currency = $2 where id = $1`, [t, cur]).then(() => ({}), e => ({ e }))), 'three_decimal_base')
  }
  for (const cur of ['GBP', 'JPY']) {
    const t = await mk('GBP')
    eq(`M2: ${cur} is taken`, said(await as(ORG, `update trips set base_currency = $2 where id = $1 returning 1`, [t, cur])), 'ok')
  }
  eq('M2: the old trip stays editable', said(await as(ORG, `update trips set name = 'renamed' where id = $1 returning 1`, [oldKwd])), 'ok')
  eq('M2: and can leave the currency', said(await as(ORG, `update trips set base_currency = 'GBP' where id = $1 returning 1`, [await (async () => { const t = await mk('GBP'); await own(`alter table trips disable trigger user`); await own(`update trips set base_currency='KWD' where id=$1`, [t]); await own(`alter table trips enable trigger user`); return t })()])), 'ok')
  const viaFn = await create('KWD', crypto.randomUUID())
  eq('M2: create_trip_v2 takes no trip currency at all (the currency is the second save, an update, refused above)', said(viaFn), 'bad_trip')

  // a trip as one made before the rule would be
  async function older(t) {
    await own(`alter table trips disable trigger user`)
    await own(`update trips set base_currency = 'KWD' where id = $1`, [t])
    await own(`alter table trips enable trigger user`)
    return t
  }
  const record = (who, t, amount, to) => as(who, `select record_payment($1,$2,$3,null,$4) j`, [t, to, amount, crypto.randomUUID()])
  for (const [cur, amount] of [['KWD', 5.139], ['KWD', 5], ['KWD', 5.14]]) {
    eq(`M2: record ${amount} on a ${cur} trip`, said(await record(P(2), oldKwd, amount, P(3))), 'three_decimal_base')
  }
  const snap = JSON.stringify({ transactions: [], balances: [], created_at: new Date().toISOString() })
  const freeze = (t, list) => as(ORG, `select freeze_settlements($1,$2::jsonb,$3::jsonb,'{}') j`, [t, snap, JSON.stringify(list)])
  eq('M2: freeze with nothing to pay', said(await freeze(oldKwd, [])), 'three_decimal_base')
  {
    const t = await older(await mk('GBP', [2, 3], { done: true }))
    const id = crypto.randomUUID()
    await own(`insert into expenses(id,trip_id,paid_by,amount,currency,description,payment_date) values ($1,$2,$3,10,'KWD','e',current_date-8)`, [id, t, P(3)])
    for (const u of [2, 3]) await own(`insert into expense_splits(expense_id,user_id,amount) values ($1,$2,5)`, [id, P(u)])
    eq('M2: freeze with the list that settles it', said(await freeze(t, [{ from: P(2), to: P(3), amount: 5, currency: 'KWD' }])), 'three_decimal_base')
    eq('M2: and it is not frozen', (await own(`select settlement_snapshot is null f from trips where id = $1`, [t]))[0].f, true)
  }
  const src = await older(await mk('GBP', [2, 3], { done: true }))
  eq('M2: a balance carried into it', said(await as(ORG, `select add_settlement_carryover($1,$2,$3,$4,$5,'KWD')`, [oldKwd, src, P(2), P(3), 1])), 'three_decimal_base')
  eq('M2: ...with three decimals', said(await as(ORG, `select add_settlement_carryover($1,$2,$3,$4,$5,'KWD')`, [oldKwd, src, P(2), P(3), 1.234])), 'three_decimal_base')
  eq('M2: ...written straight into the table (old screens)', said(await as(ORG, `insert into settlement_carryovers(trip_id,source_trip_id,from_user_id,to_user_id,amount,currency,created_by) values ($1,$2,$3,$4,1,'KWD',$5)`, [oldKwd, src, P(2), P(3), ORG])), 'three_decimal_base')
  eq('M2: nothing was stored', (await own(`select (select count(*) from settlements where trip_id=$1)::int + (select count(*) from settlement_carryovers where trip_id=$1)::int n`, [oldKwd]))[0].n, 0)
  for (const [cur, amount] of [['JPY', 500], ['GBP', 5.14]]) {
    const t = await mk(cur)
    eq(`M2: ${cur} records`, said(await as(P(2), `select record_payment($1,$2,$3,null,$4, null, null, null, true) j`, [t, P(3), amount, crypto.randomUUID()])), 'ok')
  }

  // ------------------------------------------------------------------------------------------------- S1: carried debts
  const expense = async (t, payer, sharers, each) => {
    const id = crypto.randomUUID()
    await own(`insert into expenses(id,trip_id,paid_by,amount,currency,description,payment_date) values ($1,$2,$3,$4,(select base_currency from trips where id=$2),'e',current_date-8)`, [id, t, P(payer), each * sharers.length])
    for (const u of sharers) await own(`insert into expense_splits(expense_id,user_id,amount) values ($1,$2,$3)`, [id, P(u), each])
  }
  const net = async (t, n) => Number((await own(`select coalesce((select net_minor from trip_ledger_minor($1) where user_id = $2), 0) n`, [t, P(n)]))[0].n)
  // Sam (2) owes Olive-the-payer (3) 50.00 on A
  const A = await mk('GBP', [2, 3, 4], { done: true }), B = await mk('GBP', [2, 3], { done: true })
  await expense(A, 3, [2, 3], 50)
  eq('S1: owed on A', [await net(A, 2), await net(A, 3)], [-5000, 5000])
  eq('S1: carried to B', said(await as(ORG, `select add_settlement_carryover($1,$2,$3,$4,50,'GBP')`, [B, A, P(2), P(3)])), 'ok')
  eq('S1: owed on B', [await net(B, 2), await net(B, 3)], [-5000, 5000])
  eq('S1: no longer owed on A', [await net(A, 2), await net(A, 3)], [0, 0])
  eq('S1: the same call again answers, and changes nothing', [said(await as(ORG, `select add_settlement_carryover($1,$2,$3,$4,50,'GBP')`, [B, A, P(2), P(3)])), await net(A, 2)], ['ok', 0])
  const over = await record(P(2), A, 50, P(3))
  eq('S1: paying it on A now asks first: nothing is owed there', [said(over), over.e?.detail ? JSON.parse(over.e.detail).owes_minor : null], ['over_debt', 0])
  eq('S1: they may leave A (B holds the debt)', said(await as(P(2), `select leave_trip($1)`, [A])), 'ok')
  await own(`delete from settlement_carryovers where source_trip_id = $1`, [A])
  eq('S1: taking the line back puts it back on A', [await net(A, 2), await net(B, 2)], [-5000, 0])

  // who may move a debt, and how much
  const A2 = await mk('GBP', [2, 3, 4], { done: true }), mine = await mk('GBP', [3], { by: P(2) })
  await expense(A2, 3, [2, 3], 50)
  const carry = (who, t, s, from, to, amount, cur = 'GBP') => as(who, `select add_settlement_carryover($1,$2,$3,$4,$5,$6)`, [t, s, P(from), P(to), amount, cur])
  eq('S1: a debtor\'s own new trip cannot shrink more than is owed', said(await carry(P(2), mine, A2, 2, 3, 500)), 'carry_more_than_owed')
  eq('S1: nor turn the debt round', said(await carry(P(2), mine, A2, 3, 2, 500)), 'carry_more_than_owed')
  eq('S1: nor by the table', said(await as(P(2), `insert into settlement_carryovers(trip_id,source_trip_id,from_user_id,to_user_id,amount,currency,created_by) values ($1,$2,$3,$4,500,'GBP',$4)`, [mine, A2, P(3), P(2)])), 'carry_more_than_owed')
  const hidden = await mk('GBP', [4], { by: P(2) })
  eq('S1: nor move it somewhere the other person cannot see', said(await carry(P(2), hidden, A2, 2, 3, 50)), 'not_allowed')
  eq('S1: what IS owed may be moved by somebody who does not run that trip, to a trip both are on', said(await carry(P(2), mine, A2, 2, 3, 50)), 'ok')
  eq('S1: and then it is gone from the source', await net(A2, 2), 0)

  {
    // review 143 item 18: an organiser of BOTH trips, and a site admin, are held to the same two rules, by the function and by the table
    const src = await mk('GBP', [2, 3], { done: true }), dst = await mk('GBP', [2, 3], { done: true }), without = await mk('GBP', [3])
    await expense(src, 3, [2, 3], 10)
    const BOSS = live.ADMIN
    await own(`insert into trip_participants(trip_id,user_id,role) values ($1,$2,'organizer'), ($3,$2,'organizer')`, [dst, BOSS, without])
    const direct = (who, t, from, to, amount) => as(who, `insert into settlement_carryovers(trip_id,source_trip_id,from_user_id,to_user_id,amount,currency,created_by) values ($1,$2,$3,$4,$5,'GBP',$6)`, [t, src, P(from), P(to), amount, who])
    for (const [label, who] of [['organiser of both', ORG], ['site admin', BOSS]]) {
      eq(`S1: ${label}: nothing the other way round`, said(await carry(who, dst, src, 3, 2, 1)), 'carry_more_than_owed')
      eq(`S1: ${label}: ... nor by the table`, said(await direct(who, dst, 3, 2, 1)), 'carry_more_than_owed')
      eq(`S1: ${label}: nothing into a trip one of them is not on`, said(await carry(who, without, src, 2, 3, 10)), 'not_allowed')
      eq(`S1: ${label}: ... nor by the table`, said(await direct(who, without, 2, 3, 10)), 'not_allowed')
    }
    eq('S1: and what is owed is taken', said(await carry(ORG, dst, src, 2, 3, 10)), 'ok')
  }

  // every place that reads a trip's debt asks trip_ledger_minor: the sums over the two trips never change, whatever is carried (random)
  let seed = 7
  const rnd = n => { seed = (seed * 48271) % 2147483647; return seed % n }
  const bad = []
  let moved = 0, refused = 0
  for (let s = 0; s < 40; s++) {
    const cur = ['GBP', 'JPY'][s % 2], unit = cur === 'JPY' ? 1 : 0.01
    const X = await mk(cur, [2, 3, 4], { done: true }), Y = await mk(cur, [2, 3, 4], { done: true })
    for (let i = 0; i < 1 + rnd(4); i++) await expense([X, Y][rnd(2)], 2 + rnd(3), [2, 3, 4].filter(() => rnd(3) > 0).concat([2]).filter((v, j, a) => a.indexOf(v) === j), Number(((1 + rnd(5000)) * unit).toFixed(2)))
    const before = []
    for (const n of [2, 3, 4]) before.push(await net(X, n) + await net(Y, n))
    const from = 2 + rnd(3), to = [2, 3, 4].filter(n => n !== from)[rnd(2)]
    // what the source trip's positions support between the two: the most anybody, the organiser included, can bring over
    const stands = async n => Number((await own(`select coalesce(sum(minor), 0) n from _trip_position_minor($1) where user_id = $2`, [X, P(n)]))[0].n)
    const most = Math.max(0, Math.min(-await stands(from), await stands(to)))
    eq(`S1: one unit more than that is refused (${s})`, said(await carry(ORG, Y, X, from, to, Number(((most + 1) * unit).toFixed(2)), cur)), 'carry_more_than_owed')
    if (most === 0) { refused++; continue }
    const x = await carry(ORG, Y, X, from, to, Number(((1 + rnd(most)) * unit).toFixed(2)), cur)
    moved++
    const after = []
    for (const n of [2, 3, 4]) after.push(await net(X, n) + await net(Y, n))
    if (x.e || JSON.stringify(before) !== JSON.stringify(after)) bad.push({ s, cur, said: said(x), before, after })
  }
  eq('S1: over random pairs of trips, carrying changes nobody\'s total', bad.slice(0, 2), [])
  ok('S1: enough of them had something to carry, and enough nothing', moved >= 8 && refused >= 8, { moved, refused })

  // a frozen source trip: its listed payments stop asking for what was carried (the attention list, the to-do and the payment reminder all read these rows)
  {
    const F = await mk('GBP', [2, 3, 4], { done: true }), G = await mk('GBP', [2, 3], { done: true })
    await expense(F, 3, [2, 3], 50)   // 2 owes 3 fifty
    await expense(F, 3, [4, 3], 20)   // 4 owes 3 twenty
    eq('S1 frozen: freeze', said(await freeze(F, [{ from: P(2), to: P(3), amount: 50, currency: 'GBP' }, { from: P(4), to: P(3), amount: 20, currency: 'GBP' }])), 'ok')
    const listed = async () => (await own(`select from_user_id f, amount::float a from settlements where trip_id = $1 and status = 'suggested' order by 1`, [F])).map(r => [r.f, r.a])
    eq('S1 frozen: part of it carried', said(await carry(ORG, G, F, 2, 3, 30)), 'ok')
    eq('S1 frozen: that payment is for what is left', await listed(), [[P(2), 20], [P(4), 20]])
    const H = await mk('GBP', [3, 4], { done: true })
    eq('S1 frozen: all of another carried', said(await carry(ORG, H, F, 4, 3, 20)), 'ok')
    eq('S1 frozen: that payment is gone, the others stay', await listed(), [[P(2), 20]])
    eq('S1 frozen: the trip stays frozen', (await own(`select settlement_snapshot is not null f from trips where id = $1`, [F]))[0].f, true)
  }

  // the other trip's people can read the line that shrinks their trip
  const A3 = await mk('GBP', [2, 3, 4], { done: true }), B3 = await mk('GBP', [2, 3], { done: true })
  await expense(A3, 3, [2, 3], 10)
  await carry(ORG, B3, A3, 2, 3, 10)
  eq('S1: somebody on the source trip only reads the line', (await as(P(4), `select count(*)::int n from settlement_carryovers where source_trip_id = $1`, [A3])).r?.n, 1)
  eq('S1: somebody on neither does not', (await as(P(9), `select count(*)::int n from settlement_carryovers where source_trip_id = $1`, [A3])).r?.n, 0)

  // ------------------------------------------------------------------------------------------------- the error log keeps no invite code (review 127, note 7)
  await as(ORG, `select log_client_error('boom at /join/SECRETCODE123', 'at https://x.test/join/SECRETCODE123:1', 'error-boundary', '/join/SECRETCODE123')`)
  eq('log: no invite code is stored', (await own(`select count(*)::int n from client_errors where coalesce(url,'') || message || coalesce(stack,'') like '%SECRETCODE123%'`))[0].n, 0)
  eq('log: and the report is', (await own(`select url from client_errors where message like 'boom%'`))[0]?.url, '/join/<code>')
  await as(ORG, `select log_client_error('claim failed at /claim/CLAIMCODE9', 'at https://x.test/claim/CLAIMCODE9:1', 'error-boundary', '/claim/CLAIMCODE9')`)
  eq('log: no claim code is stored either', (await own(`select count(*)::int n from client_errors where coalesce(url,'') || message || coalesce(stack,'') like '%CLAIMCODE9%'`))[0].n, 0)
  eq('log: and that report is', (await own(`select url from client_errors where message like 'claim failed%'`))[0]?.url, '/claim/<code>')

  // ------------------------------------------------------------------------------------------------- rollback
  if (exists) {
    eq('money: rollback runs', await apply(read('rehearsal/' + MIG.replace('.sql', '_rollback.sql')).replace(/^\s*(BEGIN|COMMIT);\s*$/gm, '')), null)
    eq('money: and the ledger is the earlier one again', await net(A3, 2) !== 0, true)
    eq('money: a three-decimal currency is taken again', said(await as(ORG, `update trips set base_currency = 'KWD' where id = $1 returning 1`, [await mk('GBP')])), 'ok')
  }
  await d.close?.()
}
