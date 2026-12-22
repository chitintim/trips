// THIRD RELEASE ON A LIVE-SHAPED DATABASE (lib/liveDb.mjs: live functions, constraints, column types, NOT NULLs, enums, policies and triggers).
//   * every rehearsal from 20261221 on is run where it was meant to run and must answer REHEARSAL PASS;
//   * the write probe (the live front end's writes) passes before the release and after each migration that ships in it;
//   * what the stand-in of lib/base.mjs cannot show: the date constraint, the archive guard with its switch, the public claim link, payments recorded twice;
//   * the rollback files, newest first, then the migrations again.
import fs from 'node:fs'
import path from 'node:path'
import { ROOT, U } from '../lib/base.mjs'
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
const apply = async sql => { try { await db.exec(`BEGIN;\n${sql}\n;COMMIT;`); await reset(); return null } catch (e) { await db.exec('ROLLBACK').catch(() => {}); await reset(); return e.message } }
const probe = async label => {
  const msg = await rehearse(db, 'third_release_write_probe.sql')
  ok(`write probe ${label}: PROBE PASS`, !!msg && msg.startsWith('PROBE PASS'), msg?.slice(0, 900))
}
const third = migrations().filter(f => f.slice(0, 14) > LIVE_NEWEST)
const lockdown = third.find(f => f.includes('money_lockdown'))
const release = third.filter(f => f !== lockdown)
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
  await refused('... nor inserted', P(1), '23514', `insert into trip_participants(trip_id,user_id,conditional_date) values ($1,$2,current_date - 5)`, [d, P(6)])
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
  ok('own role cannot be changed on the way', !!(await as(P(8), `update users set payment_details = '{"note":"b"}', role = 'admin' where id=$1`, [P(8)])).e)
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
  const rec = (uid, over = false, amount = 8) => as(uid, `select record_payment($1,$2,$3,null,gen_random_uuid(),$4,null,null,$5) j`, [t, P(1), amount, P(10), over])
  const a = await rec(P(10))
  eq('the payer records it: nothing to point out', [a.e?.message ?? null, a.r?.j?.possible_duplicate], [null, null])
  const b = await rec(P(1))
  eq('the receiver records it too: not blocked, and told who already did', [b.e?.message ?? null, b.r?.j?.possible_duplicate?.id === a.r?.j?.id, b.r?.j?.possible_duplicate?.recorded_by === P(10)], [null, true, true])
  eq('a different amount is not a duplicate', (await rec(P(1), false, 1)).r?.j?.possible_duplicate, null)
  const c = await rec(P(1), false, 8)
  ok('over the debt: the refusal names the duplicate too', c.e?.hint === 'over_debt' && JSON.parse(c.e.detail).possible_duplicate?.id === a.r.j.id, [c.e?.hint, c.e?.detail])
  const src = await trip(51, [1, 10], { start: -30, end: -28 })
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
  ok('... nor by an upsert', !!(await as(who, `insert into users(id, email) values ($1, 'victim@invalid.example') on conflict (id) do update set email = excluded.email`, [who])).e)
  eq('... and the address is unchanged', await email(), 'first@invalid.example')
  eq('the rest of the profile saves', (await as(who, `update users set full_name = 'Named', email = 'first@invalid.example' where id=$1`, [who])).n, 1)
  await own(`update auth.users set email = 'second@invalid.example' where id=$1`, [who])
  eq('a confirmed email change still reaches the profile', await email(), 'second@invalid.example')
  await good('the admin\'s correction (service role) still works', 'svc', `update users set email = 'third@invalid.example' where id=$1`, [who])
  eq('... and is stored', await email(), 'third@invalid.example')
  await own(`delete from auth.users where id=$1`, [who])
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
