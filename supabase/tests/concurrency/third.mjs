// REAL two-connection races for the third release's functions, on a LIVE-SHAPED database (lib/liveDb.mjs) with every third-release migration applied except the money lockdown.
//
//   TEST_PG_URL=postgres://postgres:postgres@localhost:5432/postgres node supabase/tests/concurrency/third.mjs
//
// Needs a REAL Postgres 17 (CI: .github/workflows/db.yml); it creates (and first drops) its own database "third_race". Without TEST_PG_URL it runs the same scenarios one after the other on PGlite:
// a smoke test of the scenario code and end states only, which proves nothing about locks. Each scenario runs LOCKS_ITER times (default 25), each side starting after a random offset and
// holding its locks a random moment. Asserted every time: no deadlock, no lock timeout, only the expected refusals, and the money / plan is right afterwards.
import { HOTFIX_AT } from '../lib/hotfixAt.mjs'
import fs from 'node:fs'
import path from 'node:path'
import { ROOT, U } from '../lib/base.mjs'
import { pgAdapter } from '../lib/pgAdapter.mjs'
import { buildLiveDb, migrations, LIVE_NEWEST, ADMIN } from '../lib/liveDb.mjs'

const ITER = +(process.env.LOCKS_ITER ?? 25)
const REAL = !!process.env.TEST_PG_URL
const sleep = ms => new Promise(r => setTimeout(r, ms))
const rnd = (lo, hi) => lo + Math.floor(Math.random() * (hi - lo + 1))
let pass = 0, fail = 0
const ok = (label, cond, extra) => { if (cond) pass++; else { fail++; console.log('FAIL', label, extra === undefined ? '' : JSON.stringify(extra).slice(0, 700)) } }

// ---- the database
let admin, conns
const third = migrations().filter(f => f.slice(0, 14) > LIVE_NEWEST && !f.includes('lockdown'))
const applyThird = async db => { for (const f of third) { await db.exec(`BEGIN;\n${HOTFIX_AT}${fs.readFileSync(path.join(ROOT, 'supabase/migrations', f), 'utf8')}\n;COMMIT;`); await db.exec('RESET ROLE; SET search_path = public, extensions') } }
if (REAL) {
  const root = await pgAdapter(process.env.TEST_PG_URL)
  await root.exec('DROP DATABASE IF EXISTS third_race WITH (FORCE)')
  await root.exec('CREATE DATABASE third_race')
  await root.close()
  const url = new URL(process.env.TEST_PG_URL)
  url.pathname = '/third_race'
  admin = await pgAdapter(url.href)
  const built = await buildLiveDb({ target: admin })
  ok('the live-shaped database builds', built.problems.length === 0, built.problems.slice(0, 5))
  await applyThird(admin)
  await admin.exec('ALTER DATABASE third_race SET search_path = public, extensions')
  conns = [await pgAdapter(url.href), await pgAdapter(url.href)]
} else {
  const built = await buildLiveDb()
  ok('the live-shaped database builds', built.problems.length === 0, built.problems.slice(0, 5))
  admin = built.db
  await applyThird(admin)
  conns = [admin, admin]
}

const q = (sql, p) => admin.query(sql, p).then(r => r.rows)
const q1 = async (sql, p) => (await q(sql, p))[0]
const person = async n => {
  const id = U(3000 + n)
  await q(`insert into auth.users(id, email) values ($1, $2)`, [id, `race-${n}@invalid.example`])
  return id
}

// one transaction on its own connection, as a signed-in person ('svc' = the service role)
async function tx(conn, who, sql, params, holdMs) {
  try {
    await conn.query('BEGIN')
    await conn.exec("SET LOCAL lock_timeout = '8s'; SET LOCAL statement_timeout = '30s'")
    const claims = who === 'svc' ? { role: 'service_role' } : { sub: who, role: 'authenticated' }
    await conn.query(`select set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true), set_config('request.jwt.claim.role', $3, true)`, [JSON.stringify(claims), claims.sub ?? '', claims.role])
    await conn.exec(`SET LOCAL ROLE ${claims.role}`)
    const r = await conn.query(sql, params)
    if (holdMs) await conn.query(`select pg_sleep($1)`, [holdMs / 1000])
    await conn.query('COMMIT')
    return { ok: true, row: r.rows[0] }
  } catch (e) {
    try { await conn.query('ROLLBACK') } catch { /* already aborted */ }
    return { ok: false, code: e.code, hint: e.hint, msg: e.message }
  }
}

// two calls at once. `allowed`: hints or codes a side may be refused with
const seen = {}
async function race(label, allowed, a, b) {
  const run = async (i, [who, sql, params]) => { if (REAL) await sleep(rnd(0, 15)); return tx(conns[i], who, sql, params, REAL ? rnd(0, 30) : 0) }
  let res
  if (REAL) res = await Promise.all([run(0, a), run(1, b)])
  else if (rnd(0, 1)) { const x = await run(0, a); res = [x, await run(1, b)] } else { const y = await run(1, b); res = [await run(0, a), y] }
  for (const r of res) {
    if (r.ok) continue
    const key = `${label}: ${r.hint || r.code}`
    seen[key] = (seen[key] ?? 0) + 1
    ok(`${label}: no deadlock`, r.code !== '40P01', r.msg)
    ok(`${label}: only an expected refusal`, allowed.includes(r.hint) || allowed.includes(r.code), r)
  }
  return res
}

const org = await person(1), org2 = await person(2)
let seq = 0
const newTrip = async people => {
  const id = (await q1(`insert into trips(name, location, created_by, base_currency, start_date, end_date) values ($1, 'x', $2, 'GBP', current_date + 20, current_date + 23) returning id`, ['race ' + (++seq), org])).id
  await q(`insert into trip_participants(trip_id, user_id, role) values ($1, $2, 'organizer') on conflict (trip_id, user_id) do update set role = 'organizer'`, [id, org])
  for (const [u, role] of people) await q(`insert into trip_participants(trip_id, user_id, role) values ($1, $2, $3)`, [id, u, role ?? 'participant'])
  return id
}
const uuid = async () => (await q1(`select gen_random_uuid()::text id`)).id
const SAVE = `select save_expense($1::jsonb, $2::jsonb, $3::uuid, $4::timestamptz) j`
const expenseArgs = (trip, payer, owes, id, amount = 20) => [
  JSON.stringify({ trip_id: trip, paid_by: payer, amount, currency: 'GBP', description: 'race', payment_date: '2026-12-20' }),
  JSON.stringify([{ user_id: payer, amount: amount / 2, split_type: 'equal' }, { user_id: owes, amount: amount / 2, split_type: 'equal' }]), id, null]
const addExpense = async (trip, payer, owes, amount = 20) => {
  const id = await uuid()
  const r = await tx(conns[0], payer, SAVE, expenseArgs(trip, payer, owes, id, amount))
  if (!r.ok) throw new Error('setup: ' + r.msg)
  return { id, stamp: (await q1(`select updated_at::text u from expenses where id = $1`, [id])).u }
}
const count = async (sql, p) => (await q1(sql, p)).n

const bob = await person(3)
for (let it = 0; it < ITER; it++) {
  { // 1. an edit against a delete
    const t = await newTrip([[bob]]), e = await addExpense(t, org, bob)
    const [s, d] = await race('save x delete', ['not_member', 'bad_expense', 'stale', 'not_found'],
      [bob, SAVE, ['{"description":"edited"}', null, e.id, e.stamp]], [org, `select delete_expense($1) j`, [e.id]])
    ok('save x delete: the delete wins the end state', d.ok && (await count(`select count(*)::int n from expenses where id = $1`, [e.id])) === 0
      && (await count(`select count(*)::int n from expense_splits where expense_id = $1`, [e.id])) === 0, [s, d])
  }
  { // 2. a delete against a freeze
    const t = await newTrip([[bob]]), e = await addExpense(t, org, bob)
    const sugg = JSON.stringify([{ from: bob, to: org, amount: 10, currency: 'GBP' }])
    const [d, f] = await race('delete x freeze', ['frozen', 'stale', 'stale_ledger'],
      [org, `select delete_expense($1) j`, [e.id]], [org, `select freeze_settlements($1, '{"transactions":[]}', $2::jsonb, '{}'::uuid[]) j`, [t, sugg]])
    const n = await count(`select count(*)::int n from expenses where id = $1`, [e.id])
    const frozen = (await q1(`select settlement_snapshot is not null f from trips where id = $1`, [t])).f
    ok('delete x freeze: exactly one of them happened', d.ok !== f.ok && (d.ok ? n === 0 && !frozen : n === 1 && frozen), { d, f, n, frozen })
  }
  { // 3. the receiver confirms the same payment on two devices
    const t = await newTrip([[bob]]); await addExpense(t, org, bob)
    const p = await tx(conns[0], bob, `select record_payment($1, $2, 10, null, gen_random_uuid()) j`, [t, org])
    const call = [org, `select set_payment_status($1, 'marked_paid', 'confirmed') j`, [p.row.j.id]]
    const res = await race('confirm x confirm', [], call, call)
    ok('confirm x confirm: both answered, one change', res.every(r => r.ok) && res.filter(r => r.row.j.changed).length === 1, res)
  }
  { // 4. account deletion against a new share for the same person
    const gone = await person(100 + it)
    const t = await newTrip([[gone]]), id = await uuid()
    const [del, s] = await race('delete account x save', ['account_deleted', 'not_member'],
      ['svc', `select delete_account($1, $1) j`, [gone]], [org, SAVE, expenseArgs(t, org, gone, id)])
    const u = await q1(`select deleted_at is not null d from users where id = $1`, [gone])
    const shares = await count(`select count(*)::int n from expense_splits where user_id = $1`, [gone])
    ok('delete account x save: never a new share for a deleted account', !(u.d && shares > 0), { del, s, shares })
  }
  { // 5. "Put on the plan" against "Decide"
    const t = await newTrip([[org2, 'organizer']])
    const sec = (await q1(`insert into planning_sections(trip_id, section_type, title) values ($1, 'activities', 'where') returning id`, [t])).id
    const opt = (await q1(`insert into options(section_id, title) values ($1, 'here') returning id`, [sec])).id
    const day = (await q1(`select start_date::text d from trips where id = $1`, [t])).d
    const ev = JSON.stringify({ title: 'here', event_date: day }), decideEv = JSON.stringify({ date: day })
    const res = await race('put on plan x decide', ['already_decided', 'already_on_plan'],
      [org, `select put_on_plan($1, $2::jsonb, gen_random_uuid()) j`, [opt, ev]], [org2, `select decide_question($1, $2, $3::jsonb) j`, [sec, opt, decideEv]])
    ok('put on plan x decide: one plan entry', (await count(`select count(*)::int n from trip_timeline_events where source_option_id = $1`, [opt])) === 1, res)
  }
  { // 6. archive against a save
    const t = await newTrip([[bob]]), id = await uuid()
    const [a, s] = await race('archive x save', ['archived'], [org, `select set_trip_archived($1, true) j`, [t]], [bob, SAVE, expenseArgs(t, bob, org, id)])
    const n = await count(`select count(*)::int n from expenses where id = $1`, [id])
    ok('archive x save: the trip is archived, and the expense is there exactly when the save said so', a.ok && n === (s.ok ? 1 : 0), { a, s, n })
    await q(`update trips set archived_at = null where id = $1`, [t])
  }
  { // 7. the same carried balance twice at once
    const t = await newTrip([[bob]]), src = await newTrip([[bob]])
    await addExpense(src, org, bob, 10)   // bob owes five there: only what is owed is brought over
    const call = [org, `select add_settlement_carryover($1, $2, $3, $4, 5, 'GBP') id`, [t, src, bob, org]]
    const res = await race('carry x carry', [], call, call)
    ok('carry x carry: one row, the same answer', res.every(r => r.ok) && res[0].row.id === res[1].row.id && (await count(`select count(*)::int n from settlement_carryovers where source_trip_id = $1`, [src])) === 1, res)
  }
  { // 8. payer and receiver record the same payment at once, both asking first: one writes, the other is refused and writes nothing
    const t = await newTrip([[bob]]); await addExpense(t, org, bob, 40)
    const sql = `select record_payment($1, $2, 8, null, gen_random_uuid(), $3, null, null, false, true) j`
    const res = await race('record x record', ['possible_duplicate'], [bob, sql, [t, org, bob]], [org, sql, [t, org, bob]])
    const n = await count(`select count(*)::int n from settlements where trip_id = $1`, [t])
    const lines = await count(`select count(*)::int n from activity_feed where trip_id = $1 and verb in ('settlement_marked_paid', 'settlement_confirmed')`, [t])
    ok('record x record: exactly one written, the other told about it', res.filter(r => r.ok).length === 1 && res.filter(r => r.hint === 'possible_duplicate').length === 1 && n === 1 && lines === 1, [res, n, lines])
  }
  { // 9. neither asks (today's front end, and "Record anyway"): both are written
    const t = await newTrip([[bob]]); await addExpense(t, org, bob, 40)
    const sql = `select record_payment($1, $2, 8, null, gen_random_uuid(), $3) j`
    const res = await race('record x record unasked', [], [bob, sql, [t, org, bob]], [org, sql, [t, org, bob]])
    ok('record x record unasked: both recorded', res.every(r => r.ok) && (await count(`select count(*)::int n from settlements where trip_id = $1`, [t])) === 2, res)
  }
  { // 10. two editors re-itemise from the same version, and 11. an items save against the words-only save of the same version: exactly one of each pair is written
    const t = await newTrip([[org2, 'organizer'], [bob]]), id = await uuid()
    const line = (name, total) => ({ name_original: name, quantity: 1, unit_price: total, subtotal: total, total_amount: total })
    const made = await tx(conns[0], org, `select create_itemised_expense($1::jsonb, $2::jsonb, $3, $4::uuid) j`,
      [JSON.stringify({ trip_id: t, paid_by: org, currency: 'GBP', description: 'race', payment_date: '2026-12-20' }), JSON.stringify([line('a', 10)]), 'RC' + String(100000 + it), id])
    if (!made.ok) throw new Error('setup: ' + made.msg)
    const stamp = async () => (await q1(`select updated_at::text u from expenses where id = $1`, [id])).u
    const RE = `select reitemize_expense($1, '{}'::jsonb, $2::jsonb, false, $3::timestamptz) j`
    let at = await stamp()
    let res = await race('reitemise x reitemise', ['stale'], [org, RE, [id, JSON.stringify([line('first', 11)]), at]], [org2, RE, [id, JSON.stringify([line('second', 12)]), at]])
    const rows = await q(`select name_original n from expense_line_items where expense_id = $1`, [id])
    ok('reitemise x reitemise: exactly one written, and the items are its items', res.filter(r => r.ok).length === 1 && res.filter(r => r.hint === 'stale').length === 1 && rows.length === 1 && rows[0].n === (res[0].ok ? 'first' : 'second'), { res, rows })
    at = await stamp()
    res = await race('reitemise x save', ['stale'], [org, RE, [id, JSON.stringify([line('third', 13)]), at]], [org2, SAVE, ['{"description":"words"}', null, id, at]])
    ok('reitemise x save: exactly one written', res.filter(r => r.ok).length === 1 && res.filter(r => r.hint === 'stale').length === 1, res)
    at = await stamp()
    const lineId = (await q1(`select id::text from expense_line_items where expense_id = $1`, [id])).id
    res = await race('reitemise x claim', ['stale', 'bad_line', 'overclaimed'], [org, RE, [id, JSON.stringify([line('fourth', 14)]), at]],
      [bob, `select set_my_receipt_claims($1, $2::jsonb) j`, [id, JSON.stringify([{ line_item_id: lineId, quantity: 1 }])]])
    const claims = await count(`select count(*)::int n from expense_item_claims where expense_id = $1`, [id])
    ok('reitemise x claim: a claim that went in first is never cleared by a save that had not seen it', res[1].ok ? (res[0].hint === 'stale' && claims === 1) : (res[0].ok && claims === 0), { res, claims })
  }
}

// ---- money, two at once (the rules each function is meant to keep: one record per payment, no confirmed payment taken back unseen, no carry above what is owed)
const RECORD = `select record_payment($1, $2, $3, null, $4, $5) j`
const STATUS = `select set_payment_status($1, $2, $3) j`
const FREEZE = `select freeze_settlements($1, '{"transactions":[]}', $2::jsonb, '{}'::uuid[]) j`
const REMOVE = `select delete_recorded_payment($1) j`
const removedAs = async t => (await q(`select metadata ->> 'was_status' s from activity_feed where trip_id = $1 and verb = 'settlement_retracted'`, [t])).map(r => r.s)
const rowsOf = t => q(`select id::text, from_user_id::text f, to_user_id::text t, amount::float a, status from settlements where trip_id = $1 order by status collate "C", amount`, [t])
const must = (r, what) => { if (!r.ok) throw new Error('setup, ' + what + ': ' + r.msg); return r }
// a trip where bob owes the organiser `owes`; frozen = that one payment is on the list
const owing = async (owes, frozen) => {
  const t = await newTrip([[bob], [org2, 'organizer']])
  await addExpense(t, org, bob, owes * 2)
  if (!frozen) return { t }
  must(await tx(conns[0], org, FREEZE, [t, JSON.stringify([{ from: bob, to: org, amount: owes, currency: 'GBP' }])]), 'freeze')
  return { t, listed: (await rowsOf(t))[0].id }
}
for (let it = 0; it < ITER; it++) {
  { // 12. the same request to record a payment, twice (a double tap)
    const { t } = await owing(10), call = [bob, RECORD, [t, org, 10, await uuid(), bob]]
    const res = await race('record same id twice', [], call, call)
    const rows = await rowsOf(t)
    ok('record same id twice: one payment, the second told it is the same one', res.every(r => r.ok) && res.filter(r => r.row.j.replayed).length === 1 && res[0].row.j.id === res[1].row.j.id && rows.length === 1, { res, rows })
  }
  { // 13. a listed payment marked paid from two devices
    const { t, listed } = await owing(10, true), call = [bob, STATUS, [listed, 'suggested', 'marked_paid']]
    const res = await race('mark paid x mark paid', [], call, call)
    const rows = await rowsOf(t)
    ok('mark paid x mark paid: one payment, changed once', res.every(r => r.ok) && res.filter(r => r.row.j.changed).length === 1 && rows.length === 1 && rows[0].status === 'marked_paid', { res, rows })
  }
  { // 14. the receiver confirms while the payer takes a listed payment back
    const { t, listed } = await owing(10, true)
    must(await tx(conns[0], bob, STATUS, [listed, 'suggested', 'marked_paid']), 'mark paid')
    const [c, back] = await race('confirm x take back', ['payment_changed'], [org, STATUS, [listed, 'marked_paid', 'confirmed']], [bob, STATUS, [listed, 'marked_paid', 'suggested']])
    const rows = await rowsOf(t)
    ok('confirm x take back: exactly one of them, and a confirmed payment is never taken back', c.ok !== back.ok && rows.length === 1 && rows[0].status === (c.ok ? 'confirmed' : 'suggested'), { c, back, rows })
  }
  { // 15. the receiver confirms while the payer removes a payment they recorded by hand: whichever is second is refused. A confirmed payment is never removed by the payer
    const { t } = await owing(10)
    const id = must(await tx(conns[0], bob, RECORD, [t, org, 10, await uuid(), bob]), 'record').row.j.id
    const [c, del] = await race('confirm x remove', ['payment_changed', 'not_allowed'], [org, STATUS, [id, 'marked_paid', 'confirmed']], [bob, REMOVE, [id]])
    const rows = await rowsOf(t), was = await removedAs(t)
    ok('confirm x remove: the confirmation stands and the removal is refused, or the payment is gone and the confirmation is told so; never both',
      c.ok ? (!del.ok && del.hint === 'not_allowed' && rows.length === 1 && rows[0].status === 'confirmed' && was.length === 0)
        : (c.hint === 'payment_changed' && del.ok && del.row.j.removed && del.row.j.was_status === 'marked_paid' && rows.length === 0 && was.join() === 'marked_paid'), { c, del, rows, was })
  }
  { // 15b. two people remove one payment at once: a waiting one (payer and organiser), then a confirmed one (receiver and another organiser). Removed once, one line, no error
    for (const status of ['marked_paid', 'confirmed']) {
      const t = await newTrip([[bob], [org2, 'organizer']])
      await addExpense(t, org, bob, 20)
      const id = must(await tx(conns[0], bob, RECORD, [t, org, 10, await uuid(), bob]), 'record').row.j.id
      if (status === 'confirmed') must(await tx(conns[0], org, STATUS, [id, 'marked_paid', 'confirmed']), 'confirm')
      const res = await race(`remove x remove (${status})`, [], [status === 'confirmed' ? org : bob, REMOVE, [id]], [org2, REMOVE, [id]])
      const rows = await rowsOf(t), was = await removedAs(t)
      ok(`remove x remove (${status}): one removes it, the other is told it has gone`, res.every(r => r.ok) && res.filter(r => r.row.j.removed).length === 1 && res.filter(r => r.row.j.already).length === 1 && rows.length === 0 && was.join() === status, { res, rows, was })
    }
  }
  { // 16. part of the debt is carried away while the receiver confirms a waiting payment of the rest
    const { t: src } = await owing(5), t = await newTrip([[bob]])
    const id = must(await tx(conns[0], bob, RECORD, [src, org, 2, await uuid(), bob]), 'record').row.j.id
    const amount = it % 2 ? 3 : 5   // 3 is what is left; 5 would carry the 2 already sent a second time
    const [c, carry] = await race('carry x confirm', ['carry_more_than_owed'], [org, STATUS, [id, 'marked_paid', 'confirmed']], [org, `select add_settlement_carryover($1, $2, $3, $4, $5, 'GBP') id`, [t, src, bob, org, amount]])
    const carried = (await q1(`select coalesce(sum(amount), 0)::float a from settlement_carryovers where source_trip_id = $1`, [src])).a
    ok('carry x confirm: never more carried than is still owed', c.ok && carry.ok === (amount === 3) && carried === (amount === 3 ? 3 : 0), { c, carry, carried, amount })
  }
  { // 17. the whole debt is carried away while the payer records paying it
    const { t: src } = await owing(5), t = await newTrip([[bob]])
    const [rec, carry] = await race('carry x record', ['over_debt', 'carry_more_than_owed'], [bob, RECORD, [src, org, 5, await uuid(), bob]], [org, `select add_settlement_carryover($1, $2, $3, $4, 5, 'GBP') id`, [t, src, bob, org]])
    const paid = (await rowsOf(src)).reduce((s, r) => s + r.a, 0)
    const carried = (await q1(`select coalesce(sum(amount), 0)::float a from settlement_carryovers where source_trip_id = $1`, [src])).a
    ok('carry x record: the debt is paid or carried, never both', rec.ok !== carry.ok && paid + carried === 5, { rec, carry, paid, carried })
  }
  { // 18 and 19. a freeze while the payment it would list is being recorded, by the payer (waiting) and by the receiver (confirmed)
    for (const [who, refusal] of [[bob, 'stale'], [org, 'stale_ledger']]) {
      const { t } = await owing(10)
      const [f, rec] = await race('freeze x record', ['frozen', refusal], [org, FREEZE, [t, JSON.stringify([{ from: bob, to: org, amount: 10, currency: 'GBP' }])]], [who, RECORD, [t, org, 10, await uuid(), bob]])
      const rows = await rowsOf(t)
      const frozen = (await q1(`select settlement_snapshot is not null f from trips where id = $1`, [t])).f
      ok('freeze x record: exactly one, and the debt is listed or recorded, never both', f.ok !== rec.ok && rows.length === 1 && frozen === f.ok && (rows[0].status === 'suggested') === f.ok, { f, rec, rows, frozen })
    }
  }
  { // 20. two organisers answer one question differently
    const t = await newTrip([[org2, 'organizer']])
    const sec = (await q1(`insert into planning_sections(trip_id, section_type, title) values ($1, 'activities', 'which') returning id`, [t])).id
    const opts = []
    for (const title of ['this', 'that']) opts.push((await q1(`insert into options(section_id, title) values ($1, $2) returning id::text`, [sec, title])).id)
    const res = await race('decide x decide', ['already_decided'], [org, `select decide_question($1, $2) j`, [sec, opts[0]]], [org2, `select decide_question($1, $2) j`, [sec, opts[1]]])
    const kept = (await q1(`select metadata ->> 'decided_option_id' o from planning_sections where id = $1`, [sec])).o
    ok('decide x decide: one answer stands, and it is the one who was told it worked', res.filter(r => r.ok).length === 1 && kept === opts[res[0].ok ? 0 : 1], { res, kept })
  }
}
console.log('refusals', JSON.stringify(seen))
console.log(`\n${pass} passed, ${fail} failed${REAL ? '' : ' (SEQUENTIAL smoke run on PGlite: no real interleaving)'}`)
if (REAL) { for (const c of conns) await c.close(); await admin.close() }
process.exit(fail ? 1 : 0)
