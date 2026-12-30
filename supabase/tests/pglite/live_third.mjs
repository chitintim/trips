// THIRD RELEASE ON A LIVE-SHAPED DATABASE (lib/liveDb.mjs: live functions, constraints, column types, NOT NULLs, enums, policies and triggers).
//   * every rehearsal from 20261221 on is run where it was meant to run and must answer REHEARSAL PASS;
//   * the write probe (the live front end's writes) passes before the release and after each migration that ships in it;
//   * what the stand-in of lib/base.mjs cannot show: the date constraint, the archive guard with its switch, the public claim link, payments recorded twice;
//   * the rollback files, newest first, then the migrations again.
import fs from 'node:fs'
import path from 'node:path'
import { ROOT, U } from '../lib/base.mjs'
import { HOTFIX_AT } from '../lib/hotfixAt.mjs'
import { buildLiveDb, shapeDiff, rehearse, migrations, LIVE_NEWEST, ADMIN, TEST_TRIP } from '../lib/liveDb.mjs'

let pass = 0, fail = 0
const ok = (label, cond, extra) => { if (cond) pass++; else { fail++; console.log('FAIL', label, extra === undefined ? '' : JSON.stringify(extra).slice(0, 900)) } }
const eq = (label, got, want) => ok(label, JSON.stringify(got) === JSON.stringify(want), { got, want })
const read = f => fs.readFileSync(path.join(ROOT, 'supabase', f), 'utf8')
const rehearsalOf = f => fs.readdirSync(path.join(ROOT, 'supabase/rehearsal')).find(x => x.startsWith(f.slice(0, 14)) && x.endsWith('_rehearsal.sql'))

let dry = 0
const { db, problems } = await buildLiveDb({
  before: async (f, d) => {
    const r = rehearsalOf(f)
    if (!r) return
    const msg = await rehearse(d, r)
    dry++
    ok(`${r}: REHEARSAL PASS`, !!msg && msg.startsWith('REHEARSAL PASS'), msg?.slice(0, 700))
  },
})
eq('the stand-in builds from the baseline and every live migration', problems, [])
eq('its columns, NOT NULLs, lengths, checks and enums are live\'s', await shapeDiff(db), [])
ok('the second release\'s rehearsals were all run', dry >= 13, dry)

const reset = () => db.exec('RESET ROLE; SET search_path = public, extensions')
const apply = async sql => { try { await db.exec(`BEGIN;\n${HOTFIX_AT}${sql}\n;COMMIT;`); await reset(); return null } catch (e) { await db.exec('ROLLBACK').catch(() => {}); await reset(); return e.message } }
const probe = async label => {
  const msg = await rehearse(db, 'third_release_write_probe.sql')
  ok(`write probe ${label}: PROBE PASS`, !!msg && msg.startsWith('PROBE PASS'), msg?.slice(0, 900))
}
const third = migrations().filter(f => f.slice(0, 14) > LIVE_NEWEST)
const lockdown = third.find(f => f.includes('money_lockdown'))
// the two lockdowns are not part of any release: the money one is rehearsed below, the users columns in users_lockdown.mjs
const release = third.filter(f => !f.includes('lockdown'))
await probe('before the release')
for (const f of release) {
  const pre = fs.readdirSync(path.join(ROOT, 'supabase/rehearsal')).find(x => x.startsWith(f.slice(0, 14)) && x.endsWith('_preflight.sql'))
  if (pre) { let m = null; try { await db.exec(read('rehearsal/' + pre)) } catch (e) { m = e.message } ok(`${pre} runs`, m === null, m); await reset() }
  const r = rehearsalOf(f)
  const msg = r ? await rehearse(db, r) : null
  ok(`${r}: REHEARSAL PASS`, !!msg && msg.startsWith('REHEARSAL PASS'), msg?.slice(0, 700))
  eq(`${f} applies`, await apply(read('migrations/' + f)), null)
  eq(`${f} applies again`, await apply(read('migrations/' + f)), null)
  await probe(`after ${f.slice(0, 14)}`)
}
{ const msg = await rehearse(db, rehearsalOf(lockdown)); ok('money lockdown: REHEARSAL PASS', !!msg && msg.startsWith('REHEARSAL PASS'), msg?.slice(0, 700)) }

// ---------------------------------------------------------------------------------------------------------------- helpers
const claims = async (uid, role) => {
  const c = uid ? { sub: uid, role: role ?? 'authenticated' } : role ? { role } : null
  await db.query(`select set_config('request.jwt.claims', $1, false), set_config('request.jwt.claim.sub', $2, false), set_config('request.jwt.claim.role', $3, false)`,
    [c ? JSON.stringify(c) : '', uid ?? '', c?.role ?? ''])
}
const own = async (sql, p) => { await reset(); await claims(null); return (await db.query(sql, p)).rows }
const one = async (sql, p) => (await own(sql, p))[0]
// a signed-in person ('svc' = the service role). Never throws: { r: first row, n: rows } or { e }
const as = async (uid, sql, p) => {
  await reset()
  if (uid === 'svc') { await claims(null, 'service_role'); await db.exec('SET ROLE service_role') } else { await claims(uid); await db.exec('SET ROLE authenticated') }
  try { const r = await db.query(sql, p); return { r: r.rows[0], n: r.affectedRows ?? r.rows.length, rows: r.rows } } catch (e) { return { e } } finally { await reset(); await claims(null) }
}
const good = async (label, uid, sql, p) => { const x = await as(uid, sql, p); ok(label, !x.e, x.e?.message); return x }
const refused = async (label, uid, hint, sql, p) => { const x = await as(uid, sql, p); ok(label, !!x.e && (x.e.hint === hint || x.e.code === hint), x.e ? [x.e.code, x.e.hint, x.e.message] : 'it was allowed') }

const P = n => U(200 + n) // seeded people
const T = n => `10000000-0000-0000-0000-0000000f${String(n).padStart(4, '0')}`
const trip = async (n, people, { start = 30, end = 33 } = {}) => {
  await own(`insert into trips(id,name,location,created_by,base_currency,start_date,end_date) values ($1,$2,'x',$3,'GBP',current_date+$4::int,current_date+$5::int)`, [T(n), 'Live ' + n, P(people[0]), start, end])
  for (const [i, u] of people.entries()) await own(`insert into trip_participants(trip_id,user_id,role) values ($1,$2,$3) on conflict (trip_id,user_id) do update set role = excluded.role`, [T(n), P(u), i === 0 ? 'organizer' : 'participant'])
  return T(n)
}
const staleDate = async (t, u) => {
  await own(`alter table trip_participants disable trigger guard_conditional_date`)
  await own(`update trip_participants set conditional_type = 'date', conditional_date = current_date - 40 where trip_id=$1 and user_id=$2`, [t, P(u)])
  await own(`alter table trip_participants enable trigger guard_conditional_date`)
}
const save = (uid, id, exp, splits, stamp = null) => as(uid, `select save_expense($1::jsonb,$2::jsonb,$3::uuid,$4::timestamptz) j`, [JSON.stringify(exp), splits && JSON.stringify(splits), id, stamp])
const eid = n => `e0000000-0000-0000-0000-${String(n).padStart(12, '0')}`
const exp = (t, payer, amount = 20) => ({ trip_id: t, paid_by: P(payer), amount, currency: 'GBP', description: 'dinner', payment_date: '2026-12-20' })
const split = (...p) => p.map(([u, amount]) => ({ user_id: P(u), amount, split_type: 'custom' }))
const stampOf = async id => (await one(`select updated_at::text u from expenses where id=$1`, [id])).u

// ---------------------------------------------------------------------------------------------------------------- a condition date that has passed
{
  const done = await trip(1, [1, 2], { start: -20, end: -18 })
  await staleDate(done, 2)
  await good('stale date: the person can hide the finished trip', P(2), `select set_trip_hidden($1, true)`, [done])
  await good('stale date: and archive / unarchive works', P(1), `select set_trip_archived($1, true)`, [done])
  await good('...', P(1), `select set_trip_archived($1, false)`, [done])
  await good('stale date: they can leave', P(2), `select leave_trip($1)`, [done])
  const a = await trip(2, [1, 3]), b = await trip(3, [1, 3])
  await staleDate(a, 3); await staleDate(b, 3)
  const all = await good('stale date: leave every trip', P(3), `select leave_all_trips() j`)
  eq('... left both', all.r?.j?.left?.length, 2)
  const c = await trip(4, [1, 4])
  await staleDate(c, 4)
  await good('stale date: an unrelated change to the reply row', P(4), `update trip_participants set reminders_muted = true where trip_id=$1 and user_id=$2`, [c, P(4)])
  await good('stale date: the organiser can remove them', P(1), `update trip_participants set active=false where trip_id=$1 and user_id=$2`, [c, P(4)])
  const d = await trip(5, [1, 5])
  await refused('a past date still cannot be SET', P(5), '23514', `update trip_participants set conditional_date = current_date - 5 where trip_id=$1 and user_id=$2`, [d, P(5)])
  await refused('... nor inserted (no client writes a new row at all, 20261223147000)', P(1), '42501', `insert into trip_participants(trip_id,user_id,conditional_date) values ($1,$2,current_date - 5)`, [d, P(6)])
  await good('a future date is fine', P(5), `update trip_participants set conditional_date = current_date + 5 where trip_id=$1 and user_id=$2`, [d, P(5)])
  await staleDate(d, 5)
  await good('stale date: account deletion still goes through', 'svc', `select delete_account($1, $1) j`, [P(5)])
}

// ---------------------------------------------------------------------------------------------------------------- archived trips: what is blocked, what never is
{
  const t = await trip(10, [1, 2, 3])
  await good('an expense before archiving', P(1), `insert into expenses(id,trip_id,paid_by,amount,currency,description) values ($1,$2,$3,10,'GBP','x')`, [eid(1), t, P(1)])
  await own(`insert into trip_participants(trip_id,user_id,confirmation_status,waitlist_offer_expires_at) values ($1,$2,'waitlist', now() - interval '1 hour')`, [t, P(6)])
  await good('archive', P(1), `select set_trip_archived($1, true)`, [t])
  await refused('archived: no new plan entry', P(1), 'archived', `insert into trip_timeline_events(trip_id,event_date,title,created_by) values ($1,current_date,'x',$2)`, [t, P(1)])
  await good('archived: the activity line the app adds after settling (history is not under the rule)', P(1), `insert into activity_feed(trip_id,actor,verb,entity) values ($1,$2,'settlement_confirmed','{}')`, [t, P(1)])
  const lapsed = await good('archived: the system still lapses an expired waitlist offer', 'svc', `select lapse_expired_waitlist_offers() n`)
  ok('... one lapsed', Number(lapsed.r?.n) >= 1, lapsed.r)
  { let m = null; try { await own(`update expenses set rate_source = 'auto' where id=$1`, [eid(1)]) } catch (e) { m = e.message } ok('archived: cron and the SQL editor write (history trigger included)', m === null, m) }
  await good('archived: the service role writes money fields (exchange rates)', 'svc', `update expenses set rate_source = 'x' where id=$1`, [eid(1)])
  await good('archived: a member can leave', P(3), `select leave_trip($1)`, [t])
  await good('archived: account deletion of a member', 'svc', `select delete_account($1, $1) j`, [P(2)])
  // the escape hatch: a definer function sets it, and the inner functions put back what they found
  await own(`create function public._t_hatch(p_trip uuid, p_other uuid) returns text language plpgsql security definer set search_path = public as $f$
    begin perform set_config('app.trip_lifecycle', '1', true); perform public._do_leave(p_other, auth.uid());
      update public.trips set name = 'hatched' where id = p_trip; return current_setting('app.trip_lifecycle', true); end $f$`)
  const other = await trip(11, [1, 4])
  await own(`grant execute on function public._t_hatch(uuid,uuid) to authenticated`)
  const h = await good('escape hatch: a database function writes on an archived trip', P(4), `select _t_hatch($1,$2) v`, [t, other])
  eq('... and it is still set after an inner leave', h.r?.v, '1')
  await own(`drop function public._t_hatch(uuid,uuid)`)
  // the off switch
  await refused('archived: the organiser cannot rename', P(1), 'archived', `update trips set name = 'y' where id=$1`, [t])
  await refused('no client reads or flips the switch', P(1), '42501', `update archive_guard_switch set enabled = false`)
  { let m = null; try { await db.exec(read('rehearsal/20261223110000_archive_guard_OFF.sql')) } catch (e) { m = e.message } ok('the OFF file runs', m === null, m) }
  await good('switched off: the archived trip can be changed', P(1), `update trips set name = 'y' where id=$1`, [t])
  await good('switched off: and added to', P(1), `insert into trip_timeline_events(trip_id,event_date,title,created_by) values ($1,current_date,'x',$2)`, [t, P(1)])
  await own(`update archive_guard_switch set enabled = true`)
  await refused('switched on again', P(1), 'archived', `update trips set name = 'z' where id=$1`, [t])
  await own(`delete from archive_guard_switch`)
  await refused('a missing switch row means on', P(1), 'archived', `update trips set name = 'z' where id=$1`, [t])
  await own(`insert into archive_guard_switch(id) values (true)`)
  await good('unarchive', P(1), `select set_trip_archived($1, false)`, [t])
  await refused('nothing archived: archived_at still only through the function', P(1), 'use_rpc', `update trips set archived_at = now() where id=$1`, [t])
  const fresh = await as(P(1), `insert into trips(name,location,created_by,start_date,end_date,archived_at) values ('n','x',$1,current_date,current_date,now()) returning archived_at`, [P(1)])
  ok('nothing archived: a new trip cannot arrive archived', !!fresh.e || fresh.r?.archived_at === null, fresh.r ?? fresh.e?.message)
}

// ---------------------------------------------------------------------------------------------------------------- left, then removed; past trips' names; own profile only
{
  const t = await trip(20, [1, 7])
  await good('leaves', P(7), `select leave_trip($1)`, [t])
  const names = await good('past trips for the export', P(7), `select * from my_past_trips()`)
  ok('... name and dates of the trip left', names.rows?.some(r => r.trip_id === t && r.name === 'Live 20' && !!r.start_date), names.rows)
  eq('... and nothing else', Object.keys(names.r ?? {}), ['trip_id', 'name', 'start_date', 'end_date'])
  ok('... never somebody else\'s', !(await as(P(8), `select * from my_past_trips()`)).rows.some(r => r.trip_id === t))
  await good('the organiser removes the person who had left', P(1), `update trip_participants set active=false where trip_id=$1 and user_id=$2`, [t, P(7)])
  eq('... left becomes removed', (await one(`select left_at from trip_participants where trip_id=$1 and user_id=$2`, [t, P(7)])).left_at, null)
  const x = await as(P(8), `update users set payment_details = '{"note":"mine now"}' where id=$1`, [P(7)])
  eq('somebody else\'s payment details: no row is touched', [!!x.e, x.n], [false, 0])
  eq('own payment details: one row', (await as(P(8), `update users set payment_details = '{"note":"a"}' where id=$1`, [P(8)])).n, 1)
  ok('own role cannot be changed on the way', /Only admins may change user roles/.test((await as(P(8), `update users set payment_details = '{"note":"b"}', role = 'admin' where id=$1`, [P(8)])).e?.message ?? ''))
}

// ---------------------------------------------------------------------------------------------------------------- the public claim link on an archived / frozen trip
{
  const t = await trip(30, [1, 8])
  await good('a receipt', P(1), `select create_itemised_expense($1::jsonb,$2::jsonb,'LIVE0030',$3)`, [JSON.stringify({ trip_id: t, paid_by: P(1), currency: 'GBP', description: 'bistro', payment_date: '2026-12-20', participant_ids: [P(1), P(8)] }),
    JSON.stringify([{ name_original: 'Soup', quantity: 1, unit_price: 5, subtotal: 5, total_amount: 5 }]), eid(30)])
  await own(`update expenses set claims_sent_at = now(), claim_deadline = now() + interval '2 days' where id=$1`, [eid(30)])
  await own(`insert into receipt_claim_tokens(token_hash, expense_id, user_id, expires_at) values ($1,$2,$3, now() + interval '1 day')`, ['a'.repeat(64), eid(30), P(8)])
  const act = () => as('svc', `select receipt_claim_act($1,'done') j`, ['a'.repeat(64)])
  const peek = async () => (await as('svc', `select receipt_claim_peek($1) j`, ['a'.repeat(64)])).r?.j
  await good('archive', P(1), `select set_trip_archived($1, true)`, [t])
  let a = await act()
  eq('archived: the link is refused in words the page can read, not a failure', [a.e?.message ?? null, a.r?.j?.result, a.r?.j?.reason], [null, 'refused', 'archived'])
  eq('... and peek says closed', [(await peek()).editable, (await peek()).closed_reason], [false, 'archived'])
  await good('unarchive', P(1), `select set_trip_archived($1, false)`, [t])
  await own(`update trips set settlement_snapshot = '{}'::jsonb where id=$1`, [t])
  a = await act()
  eq('frozen: refused as frozen', [a.e?.message ?? null, a.r?.j?.result, a.r?.j?.reason], [null, 'refused', 'frozen'])
}

// ---------------------------------------------------------------------------------------------------------------- the same payment from two phones; the same carried balance twice
{
  const t = await trip(50, [1, 10, 11])
  ok('a debt', !(await save(P(1), eid(50), exp(t, 1, 40), split([1, 20], [10, 20]))).e)
  // record_payment, detect before write. `who` records that P(10) paid P(1); ask = null leaves the argument out, as today's front end does
  const cid = () => crypto.randomUUID()
  const rec = (who, { amount = 8, ask = true, over = true, id = cid(), from = P(10), to = P(1), trip: tr = t } = {}) => as(who,
    `select record_payment(p_trip_id => $1, p_to_user => $2, p_amount => $3, p_note => null, p_client_id => $4, p_from_user => $5, p_method => 'Cash', p_paid_on => null, p_confirm_over => $6${ask === null ? '' : ', p_ask_duplicate => ' + !!ask}) j`,
    [tr, to, amount, id, from, over])
  const written = async () => [(await one(`select count(*)::int n from settlements where trip_id = $1`, [t])).n, (await one(`select count(*)::int n from activity_feed where trip_id = $1`, [t])).n]
  const dup = x => (x.e?.hint === 'possible_duplicate' ? JSON.parse(x.e.detail) : null)
  const firstId = cid()
  const a = await rec(P(10), { id: firstId })
  eq('nothing on record: written as usual, with no duplicate field', [a.e?.message ?? null, a.r?.j?.replayed, 'possible_duplicate' in (a.r?.j ?? {})], [null, false, false])
  let before = await written()
  const b = await rec(P(1))
  eq('the receiver records it too: refused, naming the payment, its status, who and when', [dup(b)?.id === a.r.j.id, dup(b)?.status, dup(b)?.recorded_by === P(10), !!dup(b)?.recorded_by_name, !!dup(b)?.recorded_at], [true, 'marked_paid', true, true, true])
  const mine = await rec(P(10))
  eq('the payer records it again: refused too (their own record)', [dup(mine)?.id === a.r.j.id, dup(mine)?.recorded_by === P(10)], [true, true])
  eq('... and a refusal writes no payment and no activity line', await written(), before)
  const replay = await rec(P(10), { id: firstId })
  eq('the same request sent again is a replay, not a duplicate', [replay.e?.message ?? null, replay.r?.j?.replayed, replay.r?.j?.id === a.r.j.id], [null, true, true])
  eq('over the debt as well: the duplicate is asked about first', (await rec(P(1), { over: false })).e?.hint, 'possible_duplicate')
  eq('a different amount is not a duplicate', (await rec(P(1), { amount: 1 })).e?.message ?? null, null)
  eq('the money going the other way is not a duplicate', (await rec(P(1), { from: P(1), to: P(10) })).e?.message ?? null, null)
  eq('the same figures on another trip are not a duplicate', (await (async () => { const o = await trip(52, [1, 10]); return rec(P(10), { trip: o }) })()).e?.message ?? null, null)
  const age = async secs => {
    await own(`alter table settlements disable trigger user`)
    await own(`update settlements set created_at = now() - make_interval(secs => $2) where trip_id = $1 and from_user_id = $3`, [t, secs, P(10)])
    await own(`alter table settlements enable trigger user`)
  }
  await age(9 * 60 + 50)
  eq('just inside the ten minutes: refused', (await rec(P(1))).e?.hint, 'possible_duplicate')
  await age(10 * 60 + 5)
  eq('just outside: written', (await rec(P(1))).e?.message ?? null, null)
  eq('... and the newest one, confirmed, is what the next is told', dup(await rec(P(10)))?.status, 'confirmed')
  await age(3600)
  await own(`alter table settlements disable trigger user`)
  await own(`insert into settlements(trip_id,from_user_id,to_user_id,amount,currency,status,created_by,settled_at) values ($1,$2,$3,7,'EUR','marked_paid',$2,now())`, [t, P(10), P(1)])
  await own(`alter table settlements enable trigger user`)
  eq('the same number in another currency is not a duplicate', (await rec(P(1), { amount: 7 })).e?.message ?? null, null)
  await own(`insert into settlements(trip_id,from_user_id,to_user_id,amount,currency,status,created_by,settled_at) values ($1,$2,$3,6,'GBP','suggested',$2,now())`, [t, P(10), P(1)])
  eq('a suggested row is not a recorded payment', (await rec(P(1), { amount: 6 })).e?.message ?? null, null)
  before = await written()
  const flagOff = await rec(P(1), { amount: 6, ask: false })
  eq('flag false ("Record anyway"): written although it matches', [flagOff.e?.message ?? null, flagOff.r?.j?.replayed], [null, false])
  eq('flag left out (today\'s front end): written, nobody asked', (await rec(P(10), { amount: 6, ask: null })).e?.message ?? null, null)
  eq('... two more payments and two more activity lines', await written(), [before[0] + 2, before[1] + 2])
  const c = await rec(P(1), { amount: 8, over: false, ask: false })
  ok('over the debt with nobody asked: the usual refusal, without a duplicate field', c.e?.hint === 'over_debt' && !('possible_duplicate' in JSON.parse(c.e.detail)), [c.e?.hint, c.e?.detail])
  eq('one record_payment only, closed to anon', (await own(`select pg_get_function_arguments(oid) like '%p_ask_duplicate%' x, has_function_privilege('anon', oid, 'EXECUTE') a from pg_proc where proname = 'record_payment' and pronamespace = 'public'::regnamespace`)), [{ x: true, a: false }])
  const src = await trip(51, [1, 10], { start: -30, end: -28 })
  ok('owed on the source trip', !(await save(P(1), eid(51), exp(src, 1, 6), split([1, 3], [10, 3]))).e)
  const carry = amount => as(P(1), `select add_settlement_carryover($1,$2,$3,$4,$5,'GBP') id`, [t, src, P(10), P(1), amount])
  const first = await carry(3), again = await carry(3)
  eq('the same carry-over twice: one row, the same answer', [again.e?.message ?? null, again.r?.id === first.r?.id, (await one(`select count(*)::int n from settlement_carryovers where source_trip_id=$1`, [src])).n], [null, true, 1])
  eq('another amount for the same debt: refused', (await carry(4)).e?.hint, 'already_carried')
}

// ---------------------------------------------------------------------------------------------------------------- nobody can point their profile's address at somebody else
{
  const who = '00000000-0000-4000-8000-0000000000e1'
  await own(`insert into auth.users(id, email) values ($1, 'first@invalid.example')`, [who])
  const email = async () => (await one(`select email from users where id=$1`, [who]))?.email
  eq('sign-up still makes the profile with the address', await email(), 'first@invalid.example')
  await refused('a person cannot write another address into their profile', who, 'forbidden', `update users set email = 'victim@invalid.example' where id=$1`, [who])
  await refused('... not even together with a name', who, 'forbidden', `update users set full_name = 'X', email = 'victim@invalid.example' where id=$1`, [who])
  ok('... nor by an upsert', (await as(who, `insert into users(id, email) values ($1, 'victim@invalid.example') on conflict (id) do update set email = excluded.email`, [who])).e?.code === '42501')
  eq('... and the address is unchanged', await email(), 'first@invalid.example')
  eq('the rest of the profile saves', (await as(who, `update users set full_name = 'Named', email = 'first@invalid.example' where id=$1`, [who])).n, 1)
  await own(`update auth.users set email = 'second@invalid.example' where id=$1`, [who])
  eq('a confirmed email change still reaches the profile', await email(), 'second@invalid.example')
  await good('the admin\'s correction (service role) still works', 'svc', `update users set email = 'third@invalid.example' where id=$1`, [who])
  eq('... and is stored', await email(), 'third@invalid.example')
  await own(`delete from auth.users where id=$1`, [who])
}

// ---------------------------------------------------------------------------------------------------------------- deleting a booking: whoever can edit it (20261230100000)
{
  const t = await trip(60, [1, 4, 3]) // P(1) made it
  const bk = n => `b0000000-0000-0000-0000-${String(n).padStart(12, '0')}`
  for (const n of [1, 2, 3, 4]) await own(`insert into bookings(id,trip_id,title,booked_by) values ($1,$2,'x',$3)`, [bk(n), t, P(1)])
  // the maker stops organising; P(3) organises
  await good('... another organiser', P(1), `update trip_participants set role = 'organizer' where trip_id=$1 and user_id=$2`, [t, P(3)])
  await good('... and the maker steps down', P(3), `update trip_participants set role = 'participant' where trip_id=$1 and user_id=$2`, [t, P(1)])
  const del = (uid, n) => as(uid, `delete from bookings where id=$1 returning id`, [bk(n)])
  eq('a participant deletes no booking', (await del(P(4), 1)).n, 0)
  eq('nor does somebody off the trip', (await del(P(9), 1)).n, 0)
  eq('the trip\'s maker, not an organiser, does', (await del(P(1), 1)).n, 1)
  eq('an organiser does', (await del(P(3), 2)).n, 1)
  eq('a site admin off the trip does', (await del(ADMIN, 3)).n, 1)
  await good('archive', P(3), `select set_trip_archived($1, true)`, [t])
  await refused('archived: not even the organiser', P(3), 'archived', `delete from bookings where id=$1`, [bk(4)])
}

// ---------------------------------------------------------------------------------------------------------------- adding and changing a booking: the maker too, while on the trip (20261230100100)
{
  const pre = (await db.query(read('rehearsal/20261230100100_booking_write_for_trip_maker_preflight.sql').replace(/^--.*\n/gm, ''))).rows[0]
  eq('booking write: every pre-flight column is true (applied)', Object.values(pre), [true, true, true, true])
  const t = await trip(61, [1, 4, 3]) // P(1) made it
  const id = n => `b1000000-0000-0000-0000-${String(n).padStart(12, '0')}`
  const save = (uid, n, body, expected = null, options = null) => as(uid, `select save_booking($1::jsonb, null, null, $2::uuid, $3::timestamptz, $4::jsonb)`,
    [JSON.stringify(body), id(n), expected, options && JSON.stringify(options)])
  const stamp = async n => (await one(`select updated_at::text as at from bookings where id=$1`, [id(n)])).at
  await good('booking write: another organiser', P(1), `update trip_participants set role = 'organizer' where trip_id=$1 and user_id=$2`, [t, P(3)])
  await good('... and the maker steps down', P(3), `update trip_participants set role = 'participant' where trip_id=$1 and user_id=$2`, [t, P(1)])
  eq('the maker, not an organiser, adds with the form', (await save(P(1), 1, { trip_id: t, title: 'x' })).e, undefined)
  eq('... and changes it', (await save(P(1), 1, { title: 'y' }, await stamp(1))).e, undefined)
  eq('... and the same add sent twice is a replay', (await save(P(1), 1, { trip_id: t, title: 'y' })).e, undefined)
  eq('... but removes nothing linked to it', (await save(P(1), 1, { status: 'cancelled' }, await stamp(1), { remove_event: true })).e?.hint, 'not_organizer')
  eq('a participant adds none', (await save(P(4), 2, { trip_id: t, title: 'x' })).e?.hint, 'not_organizer')
  eq('... and changes none', (await save(P(4), 1, { title: 'z' }, await stamp(1))).e?.hint, 'not_organizer')
  eq('a site admin off the trip adds one', (await save(ADMIN, 3, { trip_id: t, title: 'x' })).e, undefined)
  const row = (uid, n) => as(uid, `insert into bookings(id,trip_id,title,booked_by) values ($1,$2,'x',$3)`, [id(n), t, uid])
  eq('the row rules agree: the maker inserts', (await row(P(1), 4)).n, 1)
  eq('... a participant does not', (await row(P(4), 5)).e?.code, '42501')
  eq('... nor somebody off the trip', (await row(P(9), 6)).e?.code, '42501')
  await good('the maker is taken off the trip', P(3), `update trip_participants set active = false where trip_id=$1 and user_id=$2`, [t, P(1)])
  eq('taken off: the form is refused', (await save(P(1), 1, { title: 'after' }, await stamp(1))).e?.hint, 'not_organizer')
  eq('... and so is an add', (await save(P(1), 7, { trip_id: t, title: 'x' })).e?.hint, 'not_organizer')
  eq('... and the row rule', (await as(P(1), `update bookings set title='after' where id=$1 returning id`, [id(1)])).n, 0)
  eq('... and delete', (await as(P(1), `delete from bookings where id=$1 returning id`, [id(1)])).n, 0)
}

// ---------------------------------------------------------------------------------------------------------------- the maker taken off a trip has nothing left (20261230100200)
{
  for (const f of ['20261230100200_removed_maker_has_no_power', '20261230100300_money_decimals_refused']) {
    const pre = (await db.query(read(`rehearsal/${f}_preflight.sql`).replace(/^--.*\n/gm, ''))).rows[0]
    if (f.includes('100200')) ok(`${f}: every pre-flight column is true (applied)`, Object.values(pre).every(v => v === true), pre)
  }
  const t = await trip(62, [1, 4, 3]) // P(1) made it
  await good('removed maker: another organiser', P(1), `update trip_participants set role = 'organizer' where trip_id=$1 and user_id=$2`, [t, P(3)])
  await own(`insert into bookings(id,trip_id,title,booked_by) values ('b2000000-0000-0000-0000-000000000001',$1,'x',$2)`, [t, P(3)])
  const sec = 'b2000000-0000-0000-0000-000000000002', opt = 'b2000000-0000-0000-0000-000000000003', todo = 'b2000000-0000-0000-0000-000000000004'
  await own(`insert into planning_sections(id,trip_id,section_type,title) values ($1,$2,'activities','Where')`, [sec, t])
  await own(`insert into options(id,section_id,title) values ($1,$2,'There')`, [opt, sec])
  await own(`insert into trip_actions(id,trip_id,title,created_by,assigned_to,who_mode) values ($1,$2,'Do',$3,$4,'anyone')`, [todo, t, P(3), P(4)])
  await own(`insert into trip_notes(trip_id,user_id,content) values ($1,$2,'n')`, [t, P(3)])
  // [table, column naming the trip]: every table a person reads through can_view_trip
  const READS = [['trips', 'id'], ['bookings', 'trip_id'], ['trip_notes', 'trip_id'], ['trip_actions', 'trip_id'], ['activity_feed', 'trip_id'], ['places', 'trip_id'], ['reactions', 'trip_id'],
    ['ai_proposals', 'trip_id'], ['settlement_carryovers', 'trip_id'], ['trip_checklists', 'trip_id'], ['planning_sections', 'trip_id'], ['expenses', 'trip_id'], ['settlements', 'trip_id'],
    ['trip_timeline_events', 'trip_id'], ['trip_participants', 'trip_id'], ['trip_updates', 'trip_id'], ['trip_essentials', 'trip_id'], ['trip_chat_messages', 'trip_id'], ['expense_history', 'trip_id'], ['notifications', 'trip_id']]
  const seen = async () => {
    const out = {}
    for (const [table, col] of READS) {
      const x = await as(P(1), `select 1 from ${table} where ${col}=$1${table === 'trip_participants' ? ' and user_id <> auth.uid()' : table === 'notifications' ? ' and user_id <> auth.uid()' : ''}`, [t])
      if (!x.e && x.rows.length > 0) out[table] = x.rows.length
    }
    return out
  }
  ok('before: the maker reads the trip', (await seen()).trips === 1, await seen())
  await good('the maker is taken off', P(3), `update trip_participants set active = false where trip_id=$1 and user_id=$2`, [t, P(1)])
  eq('taken off: reads nothing of it, in any table', await seen(), {})
  eq('... not through the dashboard', (await as(P(1), `select my_dashboard()::text ~ $1 as there`, [t])).r.there, false)
  const none = async (label, sql, p) => { const x = await as(P(1), sql, p); ok(label, !!x.e || x.rows.length === 0, x) }
  await none('... changes no trip', `update trips set name='after' where id=$1 returning id`, [t])
  await none('... writes no note', `insert into trip_notes(trip_id,user_id,content) values ($1,$2,'after') returning id`, [t, P(1)])
  await refused('... marks nothing booked', P(1), 'not_organizer', `select mark_booked($1, null)`, [opt])
  await refused('... unmarks nothing', P(1), 'not_organizer', `select unmark_booked($1)`, [opt])
  await refused('... decides nothing', P(1), 'not_organizer', `select decide_question($1, $2)`, [sec, opt])
  await refused('... deletes no question', P(1), '42501', `select delete_question($1)`, [sec])
  await refused('... freezes nothing', P(1), '42501', `select freeze_settlements($1, '{}'::jsonb, '[]'::jsonb, '{}'::uuid[])`, [t])
  await refused('... unfreezes nothing', P(1), '42501', `select unfreeze_settlements($1)`, [t])
  await refused('... resets no reply', P(1), '42501', `select reset_trip_confirmations($1)`, [t])
  await refused('... ticks nobody\'s to-do', P(1), '42501', `select claim_todo('action', $1, 'tick')`, [todo])
  await good('put back', P(3), `update trip_participants set active = true where trip_id=$1 and user_id=$2`, [t, P(1)])
  eq('... and the maker reads it again', (await seen()).trips, 1)
}

// ---------------------------------------------------------------------------------------------------------------- more decimals than can be kept: refused, not rounded (20261230100300)
{
  const t = await trip(63, [1])
  const id = 'b3000000-0000-0000-0000-000000000001'
  const save = (body, expected = null) => as(P(1), `select save_booking($1::jsonb, null, null, $2::uuid, $3::timestamptz, null)`, [JSON.stringify(body), id, expected])
  const stamp = async () => (await one(`select updated_at::text as at from bookings where id=$1`, [id])).at
  const stored = async () => (await one(`select amount::text as a from bookings where id=$1`, [id])).a
  const r = await save({ trip_id: t, title: 'x', amount: 12.505, currency: 'GBP' })
  eq('form: a third decimal is refused with the hint', [r.e?.hint, r.e?.code], ['bad_amount', '22023'])
  eq('... in words', r.e?.message, 'GBP amounts can be saved with at most 2 decimal places, so that amount cannot be saved as it is.')
  eq('... an ordinary amount saves', (await save({ trip_id: t, title: 'x', amount: 12.5, currency: 'GBP' })).e, undefined)
  eq('... stored with two decimals, as before', await stored(), '12.50')
  eq('yen: a fraction is refused', (await save({ currency: 'JPY' }, await stamp())).e?.message, 'JPY amounts have no decimal places, so that amount cannot be saved as it is.')
  eq('dinars: a third decimal is refused', (await save({ amount: 1.234, currency: 'KWD' }, await stamp())).e?.hint, 'bad_amount')
  eq('100,000,000 is said in words, not a raw overflow', (await save({ amount: 100000000 }, await stamp())).e?.hint, 'bad_amount')
  const opt = 'b3000000-0000-0000-0000-000000000002', sec = 'b3000000-0000-0000-0000-000000000003'
  await own(`insert into planning_sections(id,trip_id,section_type,title) values ($1,$2,'activities','Where')`, [sec, t])
  await own(`insert into options(id,section_id,title) values ($1,$2,'There')`, [opt, sec])
  await refused('mark_booked: the same', P(1), 'bad_amount', `select mark_booked($1, '{"title":"m","amount":"9.999","currency":"GBP","status":"paid"}'::jsonb)`, [opt])
  await refused('a direct booking write: the same', P(1), 'bad_amount', `update bookings set amount = 1.005 where id=$1`, [id])
  await refused('an option price: the same', P(1), 'bad_amount', `update options set price = 1.005 where id=$1`, [opt])
  await refused('the rough cost: the same', P(1), 'bad_amount', `update trips set estimated_accommodation_cost = 1.005 where id=$1`, [t])
  await refused('... and through the new-trip call', P(1), 'bad_amount', `select create_trip_v2($1::jsonb, null, 'b3000000-0000-0000-0000-000000000004')`,
    [JSON.stringify({ name: 'n', location: 'l', start_date: '2027-05-01', end_date: '2027-05-02', estimated_accommodation_cost: 1.005 })])
  // an amount stored before the rule is left alone until it changes
  await own(`alter table bookings disable trigger guard_booking_amount`)
  await own(`update bookings set amount = 12.5, currency = 'JPY' where id=$1`, [id])
  await own(`alter table bookings enable trigger guard_booking_amount`)
  eq('a stored yen fraction does not block the rest of the booking', (await save({ title: 'renamed', amount: 12.5, currency: 'JPY' }, await stamp())).e, undefined)
}

// ---------------------------------------------------------------------------------------------------------------- roll back newest first, then apply everything again
{
  const roll = [...release].reverse()
  for (const f of roll) {
    const file = f.replace('.sql', '_rollback.sql')
    // data_rights cannot take the cascade back while an anonymised profile has lost its sign-in account; none has here (the accounts above are still there)
    let m = null
    try { await db.exec(read('rehearsal/' + file)) } catch (e) { m = e.message; await db.exec('ROLLBACK').catch(() => {}) }
    await reset(); await claims(null)
    ok(`${file} runs`, m === null, m?.slice(0, 500))
    if (f.includes('trip_lifecycle')) {
      for (const g of ['20261222130000_dashboard_rpc.sql', '20261222140000_people_waitlist_invites.sql']) eq(`... then ${g} again`, await apply(read('migrations/' + g)), null)
    }
  }
  for (const f of release) eq(`${f} applies after the rollbacks`, await apply(read('migrations/' + f)), null)
  await probe('after rolling back and applying again')
}

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
