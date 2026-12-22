// ======================================================================================================================================
// LEDGER V2 (20261221130000, work package W1-D): trip_ledger_minor + the thin trip_participant_balance_minor + freeze_settlements v3 + the settlement
// currency / frozen-carryover triggers + apply_fx_rate. Runs in its OWN in-memory database (a second PGlite: base stubs + the receipt-claims migration, the
// state the migration is written for), so the shared database the later parts snapshot is never touched. The ONE parity corpus
// (supabase/functions/_shared/money/ledgerParityCases.json, also run by vitest and Deno) is loaded case by case and the SQL ledger must equal the client's nets.
// ======================================================================================================================================
{
  const LMIG = M + '20261221130000_ledger_v2.sql'
  const ld = await openDb()
  const lq = async (sql, params) => (await ld.query(sql, params)).rows
  const lq1 = async (sql, params) => (await lq(sql, params))[0]
  const lasRole = async (u, sql, params) => {
    const sub = typeof u === 'number' ? U(u) : ''
    const role = typeof u === 'number' ? 'authenticated' : u === 'svc' ? 'service_role' : u === 'anon' ? 'anon' : ''
    await ld.query(`select set_config('request.jwt.claim.sub',$1,false), set_config('request.jwt.claim.role','',false), set_config('request.jwt.claims',$2,false)`, [sub, role ? JSON.stringify(sub ? { sub, role } : { role }) : ''])
    if (!role) return ld.query(sql, params)
    await ld.exec(`SET ROLE ${role}`)
    try { return await ld.query(sql, params) } finally { await ld.exec('RESET ROLE') }
  }
  const lcall = async (u, sql, params) => { try { return { r: (await lasRole(u, sql, params)).rows[0] } } catch (e) { return { e } } }
  const lfails = async (label, u, sql, params, want = {}) => {
    const x = await lcall(u, sql, params)
    if (!x.e) { ok(label + ' (should have failed)', false, x.r); return }
    if (want.hint) eq(label + ' hint', x.e.hint, want.hint)
    if (want.msg) ok(label + ' msg', x.e.message.includes(want.msg), x.e.message)
    if (want.code) eq(label + ' code', x.e.code, want.code)
    if (!want.hint && !want.msg && !want.code) pass++
  }

  // ---- the stubbed state the migration is written for -----------------------------------------------------------------------------------------
  await bootstrapBase(ld)
  await ld.exec(fs.readFileSync(M + '20261124090000_receipt_claims_v2.sql', 'utf8'))
  // the live pre-migration body of the balance function (from the repo migration that created it; base.mjs only copies currency_exponent out of it)
  { const m16 = fs.readFileSync(M + '20261116130000_guard_participant_removal.sql', 'utf8'); const a = m16.indexOf('CREATE OR REPLACE FUNCTION public.trip_participant_balance_minor'); await ld.exec(m16.slice(a, m16.indexOf('$$;', m16.indexOf('AS $$', a) + 5) + 3)) }
  // the stub columns are narrower than live in places (numeric(10,2) cannot hold a KWD amount or a rate with 18 decimals): widen them, stub-only
  await ld.exec(`
    ALTER TABLE expenses ALTER COLUMN amount TYPE numeric, ALTER COLUMN fx_rate TYPE numeric, ALTER COLUMN base_currency_amount TYPE numeric;
    ALTER TABLE expense_item_claims ALTER COLUMN amount_owed TYPE numeric;
    ALTER TABLE expense_line_items ALTER COLUMN unit_price TYPE numeric, ALTER COLUMN subtotal TYPE numeric, ALTER COLUMN total_amount TYPE numeric;
    CREATE TABLE IF NOT EXISTS settlement_carryovers (id uuid primary key default gen_random_uuid(), trip_id uuid not null references trips(id) on delete cascade, source_trip_id uuid not null references trips(id) on delete cascade,
      from_user_id uuid not null references users(id), to_user_id uuid not null references users(id), amount numeric(10,2) not null, currency text not null, created_by uuid not null references users(id), created_at timestamptz not null default now(),
      constraint settlement_carryovers_different_users check (from_user_id <> to_user_id), constraint settlement_carryovers_amount_check check (amount > 0), constraint settlement_carryovers_different_trips check (trip_id <> source_trip_id));
    GRANT ALL ON settlement_carryovers TO anon, authenticated, service_role;
    ALTER TABLE settlement_carryovers ALTER COLUMN amount TYPE numeric;
  `)
  // old behaviour recorded before the migration: the pre-migration freeze takes a 2-decimal amount for any currency
  const oldFreezeMd5 = (await lq1(`select md5(prosrc) m from pg_proc where proname='freeze_settlements'`)).m

  // ---- pre-flight fails loudly on the wrong state
  await ld.exec(`ALTER TABLE settlement_carryovers RENAME TO settlement_carryovers_x`)
  { let msg = null; try { await ld.exec(fs.readFileSync(LMIG, 'utf8')) } catch (e) { msg = e.message } ok('ledger pre-flight: carryovers table missing -> clear failure', !!msg && msg.includes('settlement_carryovers'), msg) }
  await ld.exec(`ALTER TABLE settlement_carryovers_x RENAME TO settlement_carryovers`)
  await ld.exec(`ALTER TABLE expenses RENAME COLUMN rate_source TO rate_source_x`)
  { let msg = null; try { await ld.exec(fs.readFileSync(LMIG, 'utf8')) } catch (e) { msg = e.message } ok('ledger pre-flight: expenses.rate_source missing -> clear failure', !!msg && msg.includes('expenses.rate_source'), msg) }
  await ld.exec(`ALTER TABLE expenses RENAME COLUMN rate_source_x TO rate_source`)
  eq('a failed pre-flight changed nothing', (await lq1(`select count(*)::int n from pg_proc where proname in ('trip_ledger_minor','apply_fx_rate')`)).n, 0)

  // the people of the corpus, then the migration (twice: it must be re-runnable)
  const UU = n => `aaaaaaaa-0000-4000-8000-${String(n).padStart(12, '0')}`
  for (let n = 1; n <= 8; n++) await ld.query(`insert into users(id, role, full_name) values ($1, 'member', $2)`, [UU(n), 'C' + n])
  await ld.exec(fs.readFileSync(LMIG, 'utf8'))
  const afterOnce = await lq1(`select md5(string_agg(proname || md5(prosrc), ',' order by proname)) m, count(*)::int n from pg_proc where pronamespace='public'::regnamespace`)
  await ld.exec(fs.readFileSync(LMIG, 'utf8'))
  eq('the migration is re-runnable: the same functions, the same bodies', await lq1(`select md5(string_agg(proname || md5(prosrc), ',' order by proname)) m, count(*)::int n from pg_proc where pronamespace='public'::regnamespace`), afterOnce)
  eq('triggers are created once each', (await lq(`select tgname from pg_trigger where tgname in ('trigger_guard_settlement_currency','trigger_guard_frozen_carryover','trigger_guard_frozen_base_currency') order by 1`)).map(r => r.tgname),
    ['trigger_guard_frozen_base_currency', 'trigger_guard_frozen_carryover', 'trigger_guard_settlement_currency'])
  ok('freeze_settlements was replaced (v3 body)', (await lq1(`select md5(prosrc) m, prosrc like '%stale_ledger%' v3 from pg_proc where proname='freeze_settlements'`)).v3 && oldFreezeMd5 !== (await lq1(`select md5(prosrc) m from pg_proc where proname='freeze_settlements'`)).m)
  eq('a single freeze_settlements overload', (await lq1(`select count(*)::int n from pg_proc where proname='freeze_settlements'`)).n, 1)

  // ---- grants
  const acl = async fn => (await lq1(`select proacl::text a from pg_proc where oid = $1::regprocedure`, [fn])).a ?? ''
  for (const [fn, who] of [['trip_ledger_minor(uuid)', 'svc'], ['trip_participant_balance_minor(uuid,uuid)', 'svc'], ['apply_fx_rate(uuid,numeric,date,text)', 'svc']]) {
    const a = await acl(fn)
    ok(`${fn}: service_role only (no PUBLIC, anon or authenticated)`, a.includes('service_role=X') && !a.includes('anon=') && !a.includes('authenticated=') && !/(^\{|,)=X/.test(a), a)
  }
  { const a = await acl('freeze_settlements(uuid,jsonb,jsonb,uuid[])'); ok('freeze_settlements: authenticated and service_role, not anon or PUBLIC', a.includes('authenticated=X') && a.includes('service_role=X') && !a.includes('anon=') && !/(^\{|,)=X/.test(a), a) }
  await lfails('authenticated cannot read the ledger function', 1, `select * from trip_ledger_minor('${T}')`, [], { code: '42501' })
  await lfails('anon cannot read the ledger function', 'anon', `select * from trip_ledger_minor('${T}')`, [], { code: '42501' })
  await lfails('authenticated cannot call apply_fx_rate', 1, `select apply_fx_rate('${T}', 1, current_date, 'latest')`, [], { code: '42501' })

  // ---- THE PARITY CORPUS: the SQL ledger equals the client's nets, for every case, and sums to zero
  const corpus = JSON.parse(fs.readFileSync(path.join(ROOT, 'supabase/functions/_shared/money/ledgerParityCases.json'), 'utf8'))
  ok('the corpus has at least 40 cases', corpus.cases.length >= 40, corpus.cases.length)
  const scoped = (id, i) => (i + 1).toString(16).padStart(8, '0') + id.slice(8)
  const TRIP = i => `10000000-0000-0000-0001-${String(i + 1).padStart(12, '0')}`
  await lasRole(null, 'select 1')   // no signed-in person while the fixtures are loaded as the table owner
  await ld.exec(`ALTER TABLE expense_item_claims DISABLE TRIGGER USER; ALTER TABLE settlements DISABLE TRIGGER trigger_guard_settlement_currency`)
  for (const [i, c] of corpus.cases.entries()) {
    await ld.query(`insert into trips(id, name, created_by, base_currency, location) values ($1, $2, $3, $4, 'nowhere')`, [TRIP(i), 'corpus ' + i, UU(1), c.base])
    for (const e of c.expenses) {
      const id = scoped(e.id, i)
      const itemised = !!e.itemised
      await ld.query(`insert into expenses(id, trip_id, paid_by, amount, currency, fx_rate, description, status, ai_parsed) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [id, TRIP(i), e.paid_by, e.amount, e.currency, e.fx_rate, e.description, itemised ? 'pending_allocation' : 'confirmed', itemised])
      for (const s of e.splits ?? []) await ld.query(`insert into expense_splits(expense_id, user_id, amount) values ($1,$2,$3)`, [id, s.user_id, s.amount])
      if (itemised) {
        let n = 0
        for (const l of e.itemised.lines) await ld.query(`insert into expense_line_items(id, expense_id, name_original, quantity, unit_price, subtotal, total_amount, line_number) values ($1,$2,'item',1,$3,$3,$3,$4)`, [scoped(l.id, i), id, l.total, ++n])
        // the stub claims table has unique (line, user): the corpus never repeats one
        for (const cl of e.itemised.claims) await ld.query(`insert into expense_item_claims(line_item_id, user_id, expense_id, quantity_claimed, amount_owed) values ($1,$2,$3,1,$4)`, [scoped(cl.line_id, i), cl.user_id, id, cl.amount_owed])
      }
    }
    for (const s of c.settlements) await ld.query(`insert into settlements(trip_id, from_user_id, to_user_id, amount, settled_at, created_by, status, currency) values ($1,$2,$3,$4,now(),$2,$5,$6)`, [TRIP(i), s.from, s.to, s.amount, s.status, s.currency])
    for (const k of c.carryovers) await ld.query(`insert into settlement_carryovers(trip_id, source_trip_id, from_user_id, to_user_id, amount, currency, created_by) values ($1,$2,$3,$4,$5,$6,$3)`, [TRIP(i), T2, k.from, k.to, k.amount, k.currency])
  }
  await ld.exec(`ALTER TABLE expense_item_claims ENABLE TRIGGER USER; ALTER TABLE settlements ENABLE TRIGGER trigger_guard_settlement_currency`)
  let corpusBad = 0
  for (const [i, c] of corpus.cases.entries()) {
    const rows = await lq(`select user_id::text u, net_minor::text n, missing_rate_count m from trip_ledger_minor($1) order by 1`, [TRIP(i)])
    const got = Object.fromEntries(rows.map(r => [r.u, Number(r.n)]))
    const want = c.expected.net
    let good = true
    for (const [u, n] of Object.entries(want)) if ((got[u] ?? 0) !== n) good = false
    for (const [u, n] of Object.entries(got)) if (!(u in want) && n !== 0) good = false
    const sum = rows.reduce((a, r) => a + Number(r.n), 0)
    if (!good || sum !== 0) { corpusBad++; console.log('FAIL ledger corpus:', c.name, JSON.stringify({ got, want, sum })) }
    // the people an unconvertible expense touches, once per expense
    const miss = {}
    for (const e of c.expenses) {
      if (e.currency !== c.base && e.fx_rate == null) for (const u of new Set([e.paid_by, ...(e.splits ?? []).map(s => s.user_id), ...(e.itemised?.claims ?? []).map(x => x.user_id)])) miss[u] = (miss[u] ?? 0) + 1
    }
    const gotMiss = Object.fromEntries(rows.filter(r => r.m > 0).map(r => [r.u, r.m]))
    if (JSON.stringify(Object.entries(miss).sort()) !== JSON.stringify(Object.entries(gotMiss).sort())) { corpusBad++; console.log('FAIL missing counts:', c.name, JSON.stringify({ miss, gotMiss })) }
    // the wrapper agrees with the ledger for every person
    for (const r of rows) {
      const w = await lq1(`select net_minor::text n, unconvertible_expenses u from trip_participant_balance_minor($1,$2)`, [TRIP(i), r.u])
      if (w.n !== r.n || w.u !== r.m) { corpusBad++; console.log('FAIL wrapper:', c.name, r.u, JSON.stringify({ w, r })) }
    }
  }
  ok(`SQL ledger == client nets for all ${corpus.cases.length} corpus cases (each sums to zero; missing-rate counts; wrapper == ledger)`, corpusBad === 0, corpusBad)
  eq('a person outside the trip has no balance (wrapper)', await lq1(`select net_minor::text n, unconvertible_expenses u from trip_participant_balance_minor($1,$2)`, [TRIP(0), U(9)]), { n: '0', u: 0 })
  eq('an unknown trip has an empty ledger', (await lq(`select * from trip_ledger_minor('99999999-0000-0000-0000-000000000000')`)).length, 0)

  // ---- hand checks of the rule itself (numbers worked out by hand, not taken from the client)
  {
    const t = '10000000-0000-0000-0002-000000000001'
    await ld.query(`insert into trips(id, name, created_by, base_currency, location) values ($1,'hand', $2, 'GBP', 'nowhere')`, [t, UU(1)])
    // EUR 10.00 at 0.8333 = 833.3 -> 833p; shares of 3.34 / 3.33 / 3.33 -> 833 * 334/1000 = 278.2.., 277.4.., 277.4.. -> floors 278 + 277 + 277 = 832, one left for the biggest remainder (278.222 has .222, 277.389 has .389 each: the SMALLER user id of the two wins the tie)
    const e = (await lq1(`insert into expenses(trip_id, paid_by, amount, currency, fx_rate, description, status) values ($1,$2,10,'EUR',0.8333,'x','confirmed') returning id`, [t, UU(1)])).id
    for (const [u, a] of [[1, 3.34], [2, 3.33], [3, 3.33]]) await ld.query(`insert into expense_splits(expense_id,user_id,amount) values ($1,$2,$3)`, [e, UU(u), a])
    eq('hand: EUR 10.00 at 0.8333 three ways nets +555 / -278 / -277 (the extra penny to the 0.389 remainder with the smaller id)', Object.fromEntries((await lq(`select user_id::text u, net_minor::int n from trip_ledger_minor($1)`, [t])).map(r => [r.u.slice(-2), r.n])), { '01': 555, '02': -278, '03': -277 })
    // the tie rule: 0.02 over three equal weights: floors 0, two left, remainders equal -> the two SMALLER ids get a penny
    const e2 = (await lq1(`insert into expenses(trip_id, paid_by, amount, currency, description, status) values ($1,$2,0.02,'GBP','y','confirmed') returning id`, [t, UU(3)])).id
    for (const u of [1, 2, 3]) await ld.query(`insert into expense_splits(expense_id,user_id,amount) values ($1,$2,0.01)`, [e2, UU(u)])
    eq('hand: 2p over three equal splits goes to the two smaller ids', Object.fromEntries((await lq(`select user_id::text u, net_minor::int n from trip_ledger_minor($1)`, [t])).map(r => [r.u.slice(-2), r.n])), { '01': 555 - 1, '02': -278 - 1, '03': -277 + 2 })
  }

  // ---- frozen trip, penny drift: a settled frozen trip must not refuse removing someone for "an open balance" of a penny (the wrapper feeds guard_participant_removal)
  {
    const t = '10000000-0000-0000-0002-000000000002'
    await ld.query(`insert into trips(id, name, created_by, base_currency, location) values ($1,'drift', $2, 'GBP', 'nowhere')`, [t, UU(1)])
    // EUR 0.04 at 0.5 = 2p, paid by 1, split 0.02 / 0.02: nets +1 / -1, each person is in ONE foreign expense (tolerance 1)
    const e = (await lq1(`insert into expenses(trip_id, paid_by, amount, currency, fx_rate, description, status) values ($1,$2,0.04,'EUR',0.5,'z','confirmed') returning id`, [t, UU(1)])).id
    for (const u of [1, 2]) await ld.query(`insert into expense_splits(expense_id,user_id,amount) values ($1,$2,0.02)`, [e, UU(u)])
    const w = async u => (await lq1(`select net_minor::text n from trip_participant_balance_minor($1,$2)`, [t, UU(u)])).n
    eq('drift: an unfrozen trip reports the penny exactly', [await w(1), await w(2)], ['1', '-1'])
    await ld.query(`update trips set settlement_snapshot = '{"transactions":[]}'::jsonb where id = $1`, [t])
    eq('drift: the same trip, frozen, counts a person within the tolerance (a penny, plus one per foreign expense) as settled', [await w(1), await w(2)], ['0', '0'])
    // a person outside the tolerance is still reported: 5p of net on a trip frozen with one foreign expense
    await ld.query(`update trips set settlement_snapshot = null where id = $1`, [t])
    const e3 = (await lq1(`insert into expenses(trip_id, paid_by, amount, currency, description, status) values ($1,$2,0.10,'GBP','g','confirmed') returning id`, [t, UU(1)])).id
    for (const u of [1, 2]) await ld.query(`insert into expense_splits(expense_id,user_id,amount) values ($1,$2,0.05)`, [e3, UU(u)])
    await ld.query(`update trips set settlement_snapshot = '{"transactions":[]}'::jsonb where id = $1`, [t])
    eq('drift: 6p of net is more than the tolerance (one penny floor + one per foreign expense), so a frozen trip still reports it', [await w(1), await w(2)], ['6', '-6'])
    await ld.query(`delete from expense_splits where expense_id in ($1,$2)`, [e, e3]); await ld.query(`update trips set settlement_snapshot = null where id = $1`, [t]); await ld.query(`delete from expenses where trip_id = $1`, [t])
  }

  // ---- freeze v3
  const base = (n) => `10000000-0000-0000-0003-${String(n).padStart(12, '0')}`
  const mkTrip = async (n, cur = 'GBP', people = [1, 2, 3, 4]) => {
    await ld.query(`insert into trips(id, name, created_by, base_currency, location) values ($1,'F' || $2::text, $3, $4, 'nowhere')`, [base(n), n, U(1), cur])
    // U(1) (the signed-in organiser in these tests) runs the trip; the corpus people C1..C4 are its participants
    await ld.query(`insert into trip_participants(trip_id,user_id,role,active) values ($1,$2,'organizer',true)`, [base(n), U(1)])
    for (const p of people) await ld.query(`insert into trip_participants(trip_id,user_id,role,active) values ($1,$2,'participant',true)`, [base(n), UU(p)])
    return base(n)
  }
  const addExp = async (t, { paid = 2, amount, cur = 'GBP', fx = null, split = [2, 3, 4], parts = null, desc = 'exp' }) => {
    const id = (await lq1(`insert into expenses(trip_id, paid_by, amount, currency, fx_rate, description, status) values ($1,$2,$3,$4,$5,$6,'confirmed') returning id`, [t, UU(paid), amount, cur, fx, desc])).id
    for (const [k, u] of split.entries()) await ld.query(`insert into expense_splits(expense_id,user_id,amount) values ($1,$2,$3)`, [id, UU(u), parts ? parts[k] : (amount / split.length).toFixed(2)])
    return id
  }
  const nets = async t => Object.fromEntries((await lq(`select user_id::text u, net_minor::text n from trip_ledger_minor($1)`, [t])).map(r => [r.u, BigInt(r.n)]))
  const dec = (minor, exp) => { const neg = minor < 0n; const a = neg ? -minor : minor; const s = a.toString().padStart(exp + 1, '0'); return (neg ? '-' : '') + (exp ? s.slice(0, -exp) + '.' + s.slice(-exp) : s) }
  // the exact payments that settle a ledger (greedy, in minor units)
  const exactPayments = (net, exp, cur) => {
    const cr = Object.entries(net).filter(([, v]) => v > 0n).map(([u, v]) => [u, v]).sort((a, b) => (b[1] > a[1] ? 1 : -1))
    const db_ = Object.entries(net).filter(([, v]) => v < 0n).map(([u, v]) => [u, -v]).sort((a, b) => (b[1] > a[1] ? 1 : -1))
    const out = []
    let i = 0, j = 0
    while (i < cr.length && j < db_.length) {
      const m = cr[i][1] < db_[j][1] ? cr[i][1] : db_[j][1]
      out.push({ from: db_[j][0], to: cr[i][0], amount: dec(m, exp), currency: cur })
      cr[i][1] -= m; db_[j][1] -= m
      if (cr[i][1] === 0n) i++
      if (db_[j][1] === 0n) j++
    }
    return out
  }
  const FREEZE = (u, t, sugg, snap = { transactions: [] }, known = []) => lcall(u, `select freeze_settlements($1,$2::jsonb,$3::jsonb,$4::uuid[]) j`, [t, JSON.stringify(snap), JSON.stringify(sugg), known])
  const unfreeze = async t => { await ld.query(`update trips set settlement_snapshot=null where id=$1`, [t]); await ld.query(`delete from settlements where trip_id=$1 and status='suggested'`, [t]) }

  // a GBP trip with one EUR expense three ways (the reviewer's example): exact suggestions pass
  const F1 = await mkTrip(1)
  await addExp(F1, { paid: 2, amount: 10, cur: 'EUR', fx: 0.8333, split: [2, 3, 4], parts: [3.34, 3.33, 3.33] })
  const n1 = await nets(F1)
  eq('F1: the ledger sums to zero', Object.values(n1).reduce((a, b) => a + b, 0n).toString(), '0')
  const ex1 = exactPayments(n1, 2, 'GBP')
  { const x = await FREEZE(1, F1, ex1); ok('F1: the exact suggestions freeze', !x.e && x.r.j.inserted === ex1.length, x.e?.message ?? x.r) }
  ok('F1: the trip is frozen and the payments are stored', (await lq1(`select (settlement_snapshot is not null) f, (select count(*)::int from settlements where trip_id=$1 and status='suggested') n from trips where id=$1`, [F1])).f)
  await unfreeze(F1)
  // the DEPLOYED client's old-rule suggestions (every split rounded on its own: the payer is one penny out) pass within T = 1
  { const drift = ex1.map((p, k) => k === 0 ? { ...p, amount: dec(BigInt(Math.round(Number(p.amount) * 100)) + 1n, 2) } : p)
    const x = await FREEZE(1, F1, drift); ok('F1: a suggestion one penny off (the old client\'s drift) is accepted within the tolerance', !x.e, x.e?.message); await unfreeze(F1) }
  await lfails('F1: three pence off is refused: stale_ledger', 1, `select freeze_settlements($1,$2::jsonb,$3::jsonb,$4::uuid[])`, [F1, '{"transactions":[]}', JSON.stringify(ex1.map((p, k) => k === 0 ? { ...p, amount: dec(BigInt(Math.round(Number(p.amount) * 100)) + 3n, 2) } : p)), []], { hint: 'stale_ledger', code: 'P0001' })
  await lfails('F1: an empty list of suggestions while money is owed is refused: stale_ledger', 1, `select freeze_settlements($1,$2::jsonb,'[]'::jsonb,$3::uuid[])`, [F1, '{"transactions":[]}', []], { hint: 'stale_ledger' })
  await lfails('F1: suggestions in another currency are refused', 1, `select freeze_settlements($1,$2::jsonb,$3::jsonb,$4::uuid[])`, [F1, '{"transactions":[]}', JSON.stringify(ex1.map(p => ({ ...p, currency: 'EUR' }))), []], { code: '22023', msg: 'trip currency' })
  const big = JSON.stringify({ transactions: [], pad: 'x'.repeat(260000) })
  await lfails('F1: a snapshot of 200 kB or more is refused', 1, `select freeze_settlements($1,$2::jsonb,$3::jsonb,$4::uuid[])`, [F1, big, JSON.stringify(ex1), []], { code: '22023', msg: 'too large' })
  await lfails('F1: a person who cannot manage the trip is refused (unchanged)', 3, `select freeze_settlements($1,$2::jsonb,$3::jsonb,$4::uuid[])`, [F1, '{"transactions":[]}', JSON.stringify(ex1), []], { code: '42501' })
  ok('F1: nothing was written by the refusals', (await lq1(`select (settlement_snapshot is null) n, (select count(*)::int from settlements where trip_id=$1) c from trips where id=$1`, [F1])).n)

  // an expense in another currency with no rate blocks the freeze, with the expenses named
  const missId = await addExp(F1, { paid: 3, amount: 50, cur: 'USD', fx: null, split: [2, 3], desc: 'Dinner in Austin' })
  { const x = await FREEZE(1, F1, ex1); ok('F1: a missing rate refuses with hint missing_rates', x.e?.hint === 'missing_rates' && x.e.code === 'P0001', x.e?.message)
    ok('F1: the refusal names the expense (DETAIL is JSON {id, description})', !!x.e && JSON.parse(x.e.detail)[0].id === missId && JSON.parse(x.e.detail)[0].description === 'Dinner in Austin', x.e?.detail)
    ok('F1: the message is plain words', !!x.e && x.e.message === '1 expense has no exchange rate yet. Open it and add one, then freeze.', x.e?.message) }
  eq('F1: the wrapper counts the unconvertible expense for the people in it', (await lq1(`select unconvertible_expenses u from trip_participant_balance_minor($1,$2)`, [F1, UU(3)])).u, 1)
  await ld.query(`delete from expenses where id=$1`, [missId])

  // same-currency trip: the tolerance is the one-penny FLOOR (DB-02: the deployed client's per-split rounding can leave two people a penny out), two pence off is refused, the exact suggestions pass
  const F2 = await mkTrip(2)
  await addExp(F2, { paid: 2, amount: 100, cur: 'GBP', split: [2, 3, 4], parts: [33.34, 33.33, 33.33] })
  const ex2 = exactPayments(await nets(F2), 2, 'GBP')
  { const pen = ex2.map((p, k) => k === 0 ? { ...p, amount: dec(BigInt(Math.round(Number(p.amount) * 100)) + 1n, 2) } : p)
    const x = await FREEZE(1, F2, pen); ok('F2: same currency, one penny off (two people a penny out, the reviewer\'s shape) is accepted within the floor tolerance', !x.e, x.e?.message)
    eq('F2: ... and what is stored is exactly what was suggested (the server only decides to accept; the ledger itself is unchanged)', (await lq(`select amount::text a from settlements where trip_id=$1 and status='suggested' order by amount`, [F2])).map(r => r.a), pen.map(p => p.amount).sort())
    await unfreeze(F2) }
  await lfails('F2: same currency, two pence off is refused', 1, `select freeze_settlements($1,$2::jsonb,$3::jsonb,$4::uuid[])`, [F2, '{"transactions":[]}', JSON.stringify(ex2.map((p, k) => k === 0 ? { ...p, amount: dec(BigInt(Math.round(Number(p.amount) * 100)) + 2n, 2) } : p)), []], { hint: 'stale_ledger' })
  { const x = await FREEZE(1, F2, ex2); ok('F2: the exact suggestions freeze', !x.e, x.e?.message) }
  // a payment already marked paid is counted as sent: the remaining suggestions are what is left
  await unfreeze(F2)
  await ld.query(`insert into settlements(trip_id, from_user_id, to_user_id, amount, settled_at, created_by, status) values ($1,$2,$3,$4,now(),$2,'marked_paid')`, [F2, ex2[0].from, ex2[0].to, ex2[0].amount])
  const mpId = (await lq1(`select id from settlements where trip_id=$1 and status='marked_paid'`, [F2])).id
  { const rest = ex2.slice(1); const x = await FREEZE(1, F2, rest, { transactions: [] }, [mpId]); ok('F2: with one payment marked paid, the remaining suggestions freeze', !x.e, x.e?.message)
    await unfreeze(F2)
    const y = await FREEZE(1, F2, ex2, { transactions: [] }, [mpId]); ok('F2: suggesting the already-marked payment again is refused (it would be paid twice)', y.e?.hint === 'stale_ledger', y.e?.message ?? y.r) }

  // a 3-decimal base currency: payments are kept to the third decimal (the old function rounded to 2)
  const F3 = await mkTrip(3, 'KWD')
  await addExp(F3, { paid: 2, amount: 10.005, cur: 'KWD', split: [2, 3, 4], parts: [3.335, 3.335, 3.335] })
  const n3 = await nets(F3)
  eq('F3: KWD ledger sums to zero in fils', Object.values(n3).reduce((a, b) => a + b, 0n).toString(), '0')
  const ex3 = exactPayments(n3, 3, 'KWD')
  ok('F3: the suggestions have three decimals', ex3.every(p => /\.\d{3}$/.test(p.amount)), ex3)
  { const x = await FREEZE(1, F3, ex3); ok('F3: KWD suggestions freeze', !x.e, x.e?.message) }
  eq('F3: the stored payments keep the third decimal', (await lq(`select amount::text a from settlements where trip_id=$1 and status='suggested' order by 1`, [F3])).map(r => r.a), ex3.map(p => p.amount).sort())
  await unfreeze(F3)
  await lfails('F3: a KWD payment of 0.0004 (rounds to zero fils) is refused', 1, `select freeze_settlements($1,$2::jsonb,$3::jsonb,$4::uuid[])`, [F3, '{"transactions":[]}', JSON.stringify([{ from: UU(3), to: UU(2), amount: 0.0004, currency: 'KWD' }]), []], { code: '22023' })
  // JPY base: 0 decimals
  const F4 = await mkTrip(4, 'JPY')
  await addExp(F4, { paid: 2, amount: 10000, cur: 'JPY', split: [2, 3, 4], parts: [3334, 3333, 3333] })
  const ex4 = exactPayments(await nets(F4), 0, 'JPY')
  { const x = await FREEZE(1, F4, ex4); ok('F4: JPY suggestions (no decimals) freeze', !x.e, x.e?.message) }

  // a trip with nothing owed freezes with no suggestions; someone in a suggestion who is not in the money is stale
  const F5 = await mkTrip(5)
  { const x = await FREEZE(1, F5, []); ok('F5: an empty trip freezes with no suggestions', !x.e, x.e?.message) }

  // the existing guards still answer first (unclaimed receipts / duplicates stay as they were)
  const F6 = await mkTrip(6)
  { const rid = (await lq1(`insert into expenses(trip_id, paid_by, amount, currency, description, status, ai_parsed) values ($1,$2,30,'GBP','receipt','unallocated',true) returning id`, [F6, UU(2)])).id
    await ld.query(`insert into expense_line_items(expense_id, name_original, quantity, unit_price, subtotal, total_amount, line_number) values ($1,'a',1,30,30,30,1)`, [rid])
    const x = await FREEZE(1, F6, []); ok('F6: an unclaimed receipt still refuses with unclaimed_receipts', x.e?.hint === 'unclaimed_receipts', x.e?.message) }

  // ---- payments are in the trip currency
  await lfails('a payment in another currency is refused on insert', null, `insert into settlements(trip_id, from_user_id, to_user_id, amount, settled_at, created_by, currency) values ($1,$2,$3,5,now(),$2,'JPY')`, [F5, UU(2), UU(3)], { code: '22023', hint: 'currency' })
  { const x = await lcall(null, `insert into settlements(trip_id, from_user_id, to_user_id, amount, settled_at, created_by, currency) values ($1,$2,$3,5,now(),$2,'GBP') returning id`, [F5, UU(2), UU(3)]); ok('a payment in the trip currency is accepted', !x.e, x.e?.message)
    await lfails('changing a payment to another currency is refused', null, `update settlements set currency='EUR' where id=$1`, [x.r.id], { code: '22023' })
    // (other updates of a payment are governed by the existing lifecycle guard, which this trigger does not touch)
  }
  { const x = await lcall(null, `insert into settlements(trip_id, from_user_id, to_user_id, amount, settled_at, created_by) values ($1,$2,$3,5,now(),$2) returning id`, [F5, UU(2), UU(3)]); ok('a payment with no currency is accepted (it means the trip currency)', !x.e, x.e?.message) }
  { const x = await lcall('svc', `insert into settlements(trip_id, from_user_id, to_user_id, amount, settled_at, created_by, currency) values ($1,$2,$3,5,now(),$2,'USD')`, [F5, UU(2), UU(3)]); ok('the service role is held to it too (it is a data rule)', !!x.e && x.e.code === '22023', x.e?.message) }

  // ---- carryovers and the base currency are part of the freeze (client roles only)
  const F7 = await mkTrip(7)
  const co = async (u, t) => lcall(u, `insert into settlement_carryovers(trip_id, source_trip_id, from_user_id, to_user_id, amount, currency, created_by) values ($1,$2,$3,$4,5,'GBP',$3) returning id`, [t, T2, UU(2), UU(3)])
  const c1 = await co(1, F7); ok('carryover insert by an organiser on an unfrozen trip is allowed', !c1.e, c1.e?.message)
  { const x = await lcall(1, `update trips set base_currency='EUR' where id=$1 returning base_currency`, [F7]); ok('base currency can change while unfrozen', !x.e && x.r.base_currency === 'EUR', x.e?.message)
    await ld.query(`update trips set base_currency='GBP' where id=$1`, [F7]) }
  await ld.query(`update trips set settlement_snapshot='{"transactions":[]}' where id=$1`, [F7])
  await lfails('carryover insert while frozen is refused (client)', 1, `insert into settlement_carryovers(trip_id, source_trip_id, from_user_id, to_user_id, amount, currency, created_by) values ($1,$2,$3,$4,5,'GBP',$3)`, [F7, T2, UU(2), UU(4)], { hint: 'frozen' })
  await lfails('carryover delete while frozen is refused (client)', 1, `delete from settlement_carryovers where id=$1`, [c1.r.id], { hint: 'frozen' })
  await lfails('base currency change while frozen is refused (client)', 1, `update trips set base_currency='EUR' where id=$1`, [F7], { hint: 'frozen' })
  { const x = await lcall(1, `update trips set name='renamed' where id=$1 returning name`, [F7]); ok('other changes to a frozen trip are not blocked by it', !x.e, x.e?.message) }
  { const x = await lcall('svc', `delete from settlement_carryovers where id=$1 returning id`, [c1.r.id]); ok('the service role is not a client: carryover delete allowed', !x.e && !!x.r, x.e?.message) }
  { const x = await lcall(null, `update trips set base_currency='EUR' where id=$1 returning base_currency`, [F7]); ok('the table owner (migrations, definer functions) may change it', !x.e, x.e?.message); await ld.query(`update trips set base_currency='GBP' where id=$1`, [F7]) }

  // ---- apply_fx_rate
  const F8 = await mkTrip(8)
  const fe = await addExp(F8, { paid: 2, amount: 100, cur: 'EUR', fx: 0.5, split: [2, 3], parts: [60, 40] })
  const fb = await addExp(F8, { paid: 2, amount: 20, cur: 'GBP', split: [2, 3] })
  const same = (label, a, b) => eq(label, Object.entries(a ?? {}).sort(), Object.entries(b).sort())
  const fx = (u, id, rate = 0.8, d = '2026-08-01', src = 'frankfurter') => lcall(u, `select apply_fx_rate($1,$2,$3::date,$4) j`, [id, rate, d, src])
  await ld.query(`update expenses set rate_source='latest' where id=$1`, [fe])   // a provisional rate (the freshly added expense carried none, which would be final)
  { const x = await fx('svc', fe); same('apply_fx_rate: updates an unfrozen foreign expense', x.r?.j, { updated: true, reason: null }) }
  eq('apply_fx_rate: expense and split amounts follow the new rate', await lq1(`select fx_rate::text r, fx_rate_date::text d, rate_source s, base_currency_amount::text b, (select string_agg(base_currency_amount::text, ',' order by amount) from expense_splits where expense_id=$1) sp from expenses where id=$1`, [fe]),
    { r: '0.8', d: '2026-08-01', s: 'frankfurter', b: '80.0', sp: '32.0,48.0' })
  { const x = await fx('svc', fb); same('apply_fx_rate: refuses an expense in the trip currency', x.r?.j, { updated: false, reason: 'base_currency' }) }
  { const x = await fx('svc', '99999999-0000-0000-0000-000000000000'); same('apply_fx_rate: unknown expense', x.r?.j, { updated: false, reason: 'not_found' }) }
  await ld.query(`update expenses set rate_source='manual', fx_rate=0.9 where id=$1`, [fe])
  { const x = await fx('svc', fe); same('apply_fx_rate: never overwrites a hand-typed rate', x.r?.j, { updated: false, reason: 'manual' }) }
  eq('apply_fx_rate: the manual rate is still there', (await lq1(`select fx_rate::text r from expenses where id=$1`, [fe])).r, '0.9')
  await ld.query(`update expenses set rate_source='frankfurter' where id=$1`, [fe])
  await ld.query(`update trips set settlement_snapshot='{"transactions":[]}' where id=$1`, [F8])
  { const x = await fx('svc', fe, 0.7); same('apply_fx_rate: refuses on a frozen trip', x.r?.j, { updated: false, reason: 'frozen' }) }
  eq('apply_fx_rate: the frozen trip is untouched', (await lq1(`select fx_rate::text r from expenses where id=$1`, [fe])).r, '0.9')
  await ld.query(`update trips set settlement_snapshot=null where id=$1`, [F8])
  await lfails('apply_fx_rate: a zero rate is refused', 'svc', `select apply_fx_rate($1, 0, '2026-08-01', 'latest')`, [fe], { code: '22023' })
  await lfails('apply_fx_rate: an unknown source is refused', 'svc', `select apply_fx_rate($1, 0.8, '2026-08-01', 'whatever')`, [fe], { code: '22023' })
  { const x = await fx('svc', fe, 0.85, '2026-08-04', 'latest'); same('apply_fx_rate: accepts source latest', x.r?.j, { updated: true, reason: null }) }
  // a settled rate is never overwritten (second line of defence behind the nightly job's own candidate rule)
  const rate = async id => (await lq1(`select fx_rate::text r, rate_source s from expenses where id=$1`, [id]))
  for (const [src, label] of [['resolved', 'a final (resolved) rate'], ['open_er_api', 'a rate the expense carried since entry (open_er_api)'], [null, 'a rate with no source']]) {
    await ld.query(`update expenses set fx_rate=0.9, rate_source=$2 where id=$1`, [fe, src])
    const x = await fx('svc', fe, 0.7, '2026-08-05', 'frankfurter'); same(`apply_fx_rate: ${label} is refused with reason final`, x.r?.j, { updated: false, reason: 'final' })
    eq(`apply_fx_rate: ${label} is untouched`, await rate(fe), { r: '0.9', s: src })
  }
  await ld.query(`update expenses set fx_rate=NULL, rate_source=NULL, fx_rate_date=NULL, base_currency_amount=NULL where id=$1`, [fe])
  { const x = await fx('svc', fe, 0.6, '2026-08-05', 'latest'); same('apply_fx_rate: a NULL rate is filled', x.r?.j, { updated: true, reason: null }); eq('... with the new rate', await rate(fe), { r: '0.6', s: 'latest' }) }
  for (const src of ['latest', 'frankfurter', 'historical']) {
    await ld.query(`update expenses set fx_rate=0.9, rate_source=$2 where id=$1`, [fe, src])
    const x = await fx('svc', fe, 0.65, '2026-08-06', 'historical'); same(`apply_fx_rate: a ${src} rate is replaced`, x.r?.j, { updated: true, reason: null })
    eq(`... by the new one (${src})`, await rate(fe), { r: '0.65', s: 'historical' })
  }
  await ld.query(`update expenses set fx_rate=0.9, rate_source='manual' where id=$1`, [fe])
  { const x = await fx('svc', fe, 0.7); same('apply_fx_rate: manual still answers manual (not final)', x.r?.j, { updated: false, reason: 'manual' }) }

  // ---- every trip in this database sums to zero (the invariant, over all the cases built above)
  const all = await lq(`select t.id::text, (select coalesce(sum(l.net_minor),0)::text from trip_ledger_minor(t.id) l) s from trips t`)
  ok(`every trip's ledger sums to zero (${all.length} trips)`, all.every(r => r.s === '0'), all.filter(r => r.s !== '0'))
  // ---- the read-only pre-flight file is valid SQL and runs on this state
  { let m = null; try { await ld.exec(fs.readFileSync(path.join(ROOT, 'supabase/rehearsal/20261221130000_ledger_v2_preflight.sql'), 'utf8')) } catch (e) { m = e.message } ok('the pre-flight SELECTs run', m === null, m) }
  // ---- the rollback file runs, restores the old bodies and removes what was added
  await ld.exec(fs.readFileSync(path.join(ROOT, 'supabase/rehearsal/20261221130000_ledger_v2_rollback.sql'), 'utf8'))
  eq('rollback: new functions and triggers are gone', [(await lq(`select proname from pg_proc where proname in ('trip_ledger_minor','apply_fx_rate','guard_settlement_currency','guard_frozen_trip_money')`)).length, (await lq(`select tgname from pg_trigger where tgname like 'trigger_guard_%currency' or tgname like 'trigger_guard_frozen_%'`)).length], [0, 0])
  ok('rollback: the old freeze_settlements and balance function are back', (await lq1(`select (select prosrc like '%stale_ledger%' from pg_proc where proname='freeze_settlements') v3, (select prosrc like '%trip_ledger_minor%' from pg_proc where proname='trip_participant_balance_minor') w`)).v3 === false)
  await ld.exec(fs.readFileSync(LMIG, 'utf8'))
  ok('re-applying after a rollback works', (await lq1(`select prosrc like '%stale_ledger%' v3 from pg_proc where proname='freeze_settlements'`)).v3)
  await ld.close?.()
}
