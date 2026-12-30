// REVIEW 182: having made a trip grants no power on it and no sight of it (20261230090000). On the database as live has it:
//   * the migration runs ALONE: pre-flight, rehearsal, apply twice, the live site's write probe before and after, rollback, again;
//   * who can read and write what: the maker as organiser, stepped down, removed, left and with no row, beside a plain participant and a site admin;
//   * an organiserless trip is rescued by a site admin;
//   * THE SWEEP: after every migration, and again with both lockdowns, no policy or function names the creator column outside the lists below.
import fs from 'node:fs'
import path from 'node:path'
import { ROOT, U } from '../lib/base.mjs'
import { HOTFIX_AT } from '../lib/hotfixAt.mjs'
import { buildLiveDb, rehearse, migrations, LIVE_NEWEST, ADMIN } from '../lib/liveDb.mjs'

let pass = 0, fail = 0
const ok = (label, cond, extra) => { if (cond) pass++; else { fail++; console.log('FAIL', label, extra === undefined ? '' : JSON.stringify(extra).slice(0, 1500)) } }
const eq = (label, got, want) => ok(label, JSON.stringify(got) === JSON.stringify(want), { got, want })
const read = f => fs.readFileSync(path.join(ROOT, 'supabase', f), 'utf8')

const NAME = '20261230090000_making_a_trip_grants_nothing'
const LIVE_APPLIED = '20261224140000' // the newest recorded as applied on live (review 178); the two lockdowns are not applied
const { db } = await buildLiveDb({})
const reset = () => db.exec('RESET ROLE; SET search_path = public, extensions')
const apply = async sql => { try { await db.exec(`BEGIN;\n${HOTFIX_AT}${sql}\n;COMMIT;`); await reset(); return null } catch (e) { await db.exec('ROLLBACK').catch(() => {}); await reset(); return e.message } }
const pending = migrations().filter(f => f.slice(0, 14) > LIVE_NEWEST)
for (const f of pending.filter(f => f.slice(0, 14) <= LIVE_APPLIED && !f.includes('lockdown'))) eq(`live state: ${f}`, await apply(read('migrations/' + f)), null)

const claims = async uid => db.query(`select set_config('request.jwt.claims', $1, false), set_config('request.jwt.claim.sub', $2, false)`,
  [uid ? JSON.stringify({ sub: uid, role: 'authenticated' }) : '', uid ?? ''])
const own = async (sql, p) => { await reset(); await claims(null); return (await db.query(sql, p)).rows }
// one statement as a signed-in person, inside a transaction that is rolled back unless `keep`
const as = async (uid, sql, p, keep = false) => {
  await reset(); await db.exec('BEGIN')
  try {
    await claims(uid); await db.exec('SET LOCAL ROLE authenticated')
    const r = await db.query(sql, p)
    await db.exec(keep ? 'COMMIT' : 'ROLLBACK')
    return { rows: r.rows, n: r.rows.length || r.affectedRows || 0 }
  } catch (e) { await db.exec('ROLLBACK').catch(() => {}); return { e } } finally { await reset(); await claims(null) }
}

// ---------------------------------------------------------------------------------------------------------------- the people and their trips
const P = n => U(200 + n)
const MAKER = P(1), ORG = P(3), MEMBER = P(4)
const id = (kind, n) => `c182${String(kind).padStart(4, '0')}-0000-0000-0000-${String(n).padStart(12, '0')}`
const STATES = ['organiser', 'stepped down', 'removed', 'left', 'no row']
const trips = {}
// the fixtures are written by the database's owner, past the guards on who may change a role
await own(`select set_config('app.trip_lifecycle', '1', false)`)
for (const [i, state] of STATES.entries()) {
  const n = i + 1
  const t = id(0, n)
  trips[state] = { t, n, sec: id(1, n), opt: id(2, n), todo: id(3, n), booking: id(4, n), expense: id(5, n), payment: id(6, n) }
  const x = trips[state]
  await own(`insert into trips(id,name,location,created_by,base_currency,start_date,end_date,confirmation_enabled) values ($1,'Creator rule','x',$2,'GBP',current_date+30,current_date+33,true)`, [t, MAKER])
  for (const [u, role] of [[MAKER, 'organizer'], [ORG, 'organizer'], [MEMBER, 'participant']]) {
    await own(`insert into trip_participants(trip_id,user_id,role,confirmation_status) values ($1,$2,$3,'confirmed') on conflict (trip_id,user_id) do update set role = excluded.role, confirmation_status = 'confirmed'`, [t, u, role])
  }
  await own(`insert into planning_sections(id,trip_id,section_type,title) values ($1,$2,'activities','Where')`, [x.sec, t])
  await own(`insert into options(id,section_id,title) values ($1,$2,'There')`, [x.opt, x.sec])
  await own(`insert into bookings(id,trip_id,title,booked_by) values ($1,$2,'Chalet',$3)`, [x.booking, t, ORG])
  await own(`insert into trip_notes(trip_id,user_id,content) values ($1,$2,'note')`, [t, ORG])
  await own(`insert into trip_actions(id,trip_id,title,created_by,assigned_to,who_mode) values ($1,$2,'Do',$3,$3,'anyone')`, [x.todo, t, ORG])
  await own(`insert into trip_checklists(trip_id,title,created_by) values ($1,'List',$2)`, [t, ORG])
  await own(`insert into activity_feed(trip_id,actor,verb,entity) values ($1,$2,'note_added','{}')`, [t, ORG])
  await own(`insert into places(trip_id,name) values ($1,'Place')`, [t])
  await own(`insert into trip_timeline_events(trip_id,event_date,title,created_by) values ($1,current_date+30,'Plan',$2)`, [t, ORG])
  await own(`insert into ai_proposals(trip_id,created_by,source_text,actions) values ($1,$2,'pasted','[]')`, [t, ORG])
  await own(`insert into expenses(id,trip_id,description,amount,currency,paid_by,payment_date,category) values ($1,$2,'Food',10,'GBP',$3,current_date,'food')`, [x.expense, t, ORG])
  await own(`insert into expense_splits(expense_id,user_id,amount,split_type) values ($1,$2,10,'equal')`, [x.expense, MEMBER])
  await own(`insert into settlements(id,trip_id,from_user_id,to_user_id,amount,created_by,status,settled_at) values ($1,$2,$3,$4,10,$4,'suggested',now())`, [x.payment, t, MEMBER, ORG])
  // somebody marked an option booked, so that it can be unmarked
  const marked = await as(ORG, `select mark_booked($1, null)`, [x.opt], true)
  ok(`${state}: fixture booked`, !marked.e, marked.e?.message)
  await own(`update trips set settlement_snapshot = '{"balances":[]}'::jsonb where id=$1`, [t])
  if (state !== 'organiser') await own(`update trip_participants set role = 'participant' where trip_id=$1 and user_id=$2`, [t, MAKER])
  if (state === 'removed') await own(`update trip_participants set active = false where trip_id=$1 and user_id=$2`, [t, MAKER])
  if (state === 'left') await own(`update trip_participants set active = false, left_at = now() where trip_id=$1 and user_id=$2`, [t, MAKER])
  if (state === 'no row') await own(`delete from trip_participants where trip_id=$1 and user_id=$2`, [t, MAKER])
}

await own(`select set_config('app.trip_lifecycle', '', false)`)

const TABLES = ['trips', 'bookings', 'trip_notes', 'trip_actions', 'trip_checklists', 'activity_feed', 'places', 'trip_timeline_events', 'ai_proposals', 'expenses', 'settlements', 'planning_sections', 'trip_participants']
const WRITES = {
  'rename the trip': x => [`update trips set name = 'Renamed' where id=$1 returning id`, [x.t]],
  'change trip settings': x => [`update trips set capacity_limit = 9 where id=$1 returning id`, [x.t]],
  'add a note': (x, u) => [`insert into trip_notes(trip_id,user_id,content) values ($1,$2,'new') returning id`, [x.t, u]],
  'add a question': x => [`insert into planning_sections(trip_id,section_type,title) values ($1,'activities','New') returning id`, [x.t]],
  'change an option': x => [`update options set title = 'Changed' where id=$1 returning id`, [x.opt]],
  'delete a question': x => [`select delete_question($1)`, [x.sec]],
  'decide a question': x => [`select decide_question($1, $2)`, [x.sec, x.opt]],
  'mark booked': x => [`select mark_booked($1, null)`, [x.opt]],
  'undo booked': x => [`select unmark_booked($1)`, [x.opt]],
  'reset replies': x => [`select reset_trip_confirmations($1)`, [x.t]],
  'unfreeze balances': x => [`select unfreeze_settlements($1)`, [x.t]],
  'tick another\'s to-do': x => [`select claim_todo('action', $1, 'tick')`, [x.todo]],
  'add a booking': x => [`select save_booking($1::jsonb, null, null, gen_random_uuid())`, [JSON.stringify({ trip_id: x.t, title: 'New' })]],
  'delete a booking (row)': x => [`delete from bookings where id=$1 returning id`, [x.booking]],
  'delete the trip': x => [`select 1 where (trip_delete_check($1) ->> 'reason') is distinct from 'not_allowed'`, [x.t]],
}
const reads = async (uid, x) => {
  const out = []
  for (const table of TABLES) {
    const col = table === 'trips' ? 'id' : 'trip_id'
    const r = await as(uid, `select 1 from ${table} where ${col}=$1${table === 'trip_participants' ? ' and user_id <> auth.uid()' : ''}`, [x.t])
    if (!r.e && r.rows.length) out.push(table)
  }
  return out
}
const writes = async (uid, x) => {
  const out = []
  for (const [label, make] of Object.entries(WRITES)) {
    const [sql, p] = make(x, uid)
    const r = await as(uid, sql, p)
    if (!r.e && r.n > 0) out.push(label)
  }
  return out
}
const table = async () => {
  const out = {}
  for (const state of STATES) out[state] = { reads: await reads(MAKER, trips[state]), writes: await writes(MAKER, trips[state]) }
  out.participant = { reads: await reads(MEMBER, trips['stepped down']), writes: await writes(MEMBER, trips['stepped down']) }
  out['site admin'] = { reads: await reads(ADMIN, trips['no row']), writes: await writes(ADMIN, trips['no row']) }
  return out
}

// ---------------------------------------------------------------------------------------------------------------- the migration, alone
const probe = async label => {
  for (const file of ['third_release_write_probe.sql', 'payment_write_probe.sql', 'round4_write_probe.sql']) {
    const msg = await rehearse(db, file)
    ok(`${file} ${label}: PROBE PASS`, !!msg && msg.startsWith('PROBE PASS'), msg?.slice(0, 1500))
    console.log(`${file} ${label}: ${msg?.slice(0, msg.indexOf(')') + 1)}`)
  }
}
const rows = async file => (await own(read('rehearsal/' + file).replace(/^--.*\n/gm, '')))[0]
await probe('on the live state, before')
const counted = await rows(`${NAME}_preflight.sql`)
ok('pre-flight: every true/false column is true', Object.values(counted).filter(v => typeof v === 'boolean').every(Boolean), counted)
ok('pre-flight counts the makers off their trip and those who stepped down', Number(counted.makers_off_their_trip) >= 3 && Number(counted.makers_stepped_down) >= 1, counted)
const msg = await rehearse(db, `${NAME}_rehearsal.sql`)
ok('rehearsal: REHEARSAL PASS', !!msg && msg.startsWith('REHEARSAL PASS'), msg?.slice(0, 900))
await reset()
const before = await table()
eq('applies on the live state, with nothing else of this batch', await apply(read(`migrations/${NAME}.sql`)), null)
eq('applies again', await apply(read(`migrations/${NAME}.sql`)), null)
const after = await table()
await probe('on the live state, after')
if (process.env.CREATOR_TABLE) console.log(JSON.stringify({ before, after }, null, 1))

// ---------------------------------------------------------------------------------------------------------------- the table
ok('before (the fault): a removed maker read the trip and its bookings and wrote to it', before.removed.reads.includes('trips') && before.removed.reads.includes('bookings') && before.removed.writes.includes('unfreeze balances'), before.removed)
for (const state of ['removed', 'left', 'no row']) eq(`after: ${state} reads and writes nothing`, after[state], { reads: [], writes: [] })
eq('after: a maker who stepped down is an ordinary participant', after['stepped down'], after.participant)
eq('after: an organiser can do all of it', Object.keys(WRITES).filter(w => !after.organiser.writes.includes(w)), [])
eq('after: a site admin reads and writes exactly what they did before', after['site admin'], before['site admin'])
eq('after: nobody lost a read they should have', [after.organiser.reads, after.participant.reads], [before.organiser.reads, before.participant.reads])
eq('a maker who organises reads what they read before', after.organiser, before.organiser)

// ---------------------------------------------------------------------------------------------------------------- nothing needs the maker as a fallback
{
  const x = trips['left']
  const last = await as(ORG, `select leave_trip($1)`, [x.t])
  eq('the last organiser cannot leave', last.e?.hint, 'cannot_leave')
  await own(`select set_config('app.trip_lifecycle', '1', false)`)
  await own(`update trip_participants set role = 'participant' where trip_id=$1`, [x.t])
  await own(`select set_config('app.trip_lifecycle', '', false)`)
  const named = await as(ADMIN, `select set_participant_role($1, $2, 'organizer')`, [x.t, MEMBER])
  ok('a trip with no organiser: a site admin appoints one', !named.e, named.e?.message)
  // the same on an archived trip
  const archived = await as(ADMIN, `select set_trip_archived($1, true)`, [x.t], true)
  ok('... archived for the next check', !archived.e, archived.e?.message)
  const again = await as(ADMIN, `select set_participant_role($1, $2, 'organizer')`, [x.t, MEMBER])
  ok('an archived trip with no organiser: a site admin appoints one', !again.e, again.e?.message)
}

// ---------------------------------------------------------------------------------------------------------------- roll back and apply again
eq('rollback runs', await (async () => { try { await db.exec(read(`rehearsal/${NAME}_rollback.sql`)); await reset(); return null } catch (e) { await db.exec('ROLLBACK').catch(() => {}); await reset(); return e.message } })(), null)
eq('... and the old rule is back', (await reads(MAKER, trips.removed)).includes('bookings'), true)
await probe('after the rollback')
eq('applies after the rollback', await apply(read(`migrations/${NAME}.sql`)), null)

// ---------------------------------------------------------------------------------------------------------------- THE SWEEP
// Every function that names `created_by` and is about trips (names the table, or is a trigger on it), comments stripped, and the same for payments. A text search
// cannot tell whose column it is, so each is listed with what it does with it. A new name AND a stale one fail: read it, then add or drop the line.
const TRIP_FUNCTIONS = {
  _trip_delete_rule: 'KEEP (K1): deleting a trip needs the maker AND an organiser: the column narrows a power',
  create_trip_v2: 'KEEP (K2): a repeated create is recognised by who made it',
  create_trip_with_participant: 'KEEP (K2): writes the column as the trip is made',
  guard_immutable_keys: 'KEEP (K2): the column cannot be changed',
  guard_profile_delete: 'KEEP (K2): an account that made a trip is not hard-deleted',
  note_own_participation: 'KEEP (K2): records how somebody joined',
  get_invitation_preview: 'KEEP (K2): shows the maker\'s first name',
  guard_trip_invite_message: 'KEEP (K2): as the trip is made, whose words the invitation message is',
  add_settlement_carryover: 'another table: writes who carried the balance',
  create_itemised_expense: 'another table: writes who made the claim link',
  create_trip_invitation: 'another table: writes who made the invite link',
  delete_account: 'another table: the account\'s own assistant proposals and links',
  freeze_settlements: 'another table: writes who froze on each payment',
  record_payment: 'another table: who recorded a payment (replay and words)',
  save_my_plan_item: 'another table: a person\'s own plan entry',
  save_trip_essential: 'another table: writes who saved it',
  send_receipt_to_table: 'another table: who put a claim down',
  set_my_travel: 'another table: writes who made the travel entry',
  trim_carried_proposals: 'another table: who recorded a carried payment',
}
const SETTLEMENT_FUNCTIONS = {
  _trip_delete_rule: 'the trip\'s column, not a payment\'s',
  delete_account: 'another table',
  guard_immutable_keys: 'KEEP: a payment\'s writer cannot be changed',
  guard_profile_delete: 'the trip\'s column',
  trim_carried_proposals: 'KEEP: writes who proposed a re-split carried payment; grants nothing',
  freeze_settlements: 'writes who froze (who may freeze is settlement_assert_can_manage: organiser or site admin)',
  record_payment: 'recognises a repeat of the same record, and writes who recorded it',
  delete_recorded_payment: 'KEEP (row 19): the payer takes back their own record',
  guard_settlement_party_update: 'KEEP: refuses a change to a payment\'s writer; the column grants nothing there',
}
const TRIP_POLICIES = { 'trips | Authenticated users can create trips': 'KEEP (K2): you can only make a trip in your own name' }
const SETTLEMENT_POLICIES = {
  'settlements | Participants can create settlements': 'KEEP: you write a payment in your own name (the money lockdown drops the rule)',
}
const strip = s => s.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/--[^\n]*/g, ' ')
const found = async () => {
  const fns = (await own(`select proname n, prosrc s from pg_proc where pronamespace = 'public'::regnamespace and proname not like 'rh\\_%'`)).map(f => ({ n: f.n, s: strip(f.s) }))
  const pols = (await own(`select tablename t, policyname n, coalesce(qual,'') || ' ' || coalesce(with_check,'') e from pg_policies`))
  const triggers = async table => new Set((await own(`select distinct p.proname n from pg_trigger t join pg_proc p on p.oid = t.tgfoid where t.tgrelid = $1::regclass and not t.tgisinternal`, [table])).map(r => r.n))
  const [onTrips, onSettlements] = [await triggers('public.trips'), await triggers('public.settlements')]
  const names = (list, test) => [...new Set(list.filter(test).map(x => x.n))].sort()
  return {
    tripFunctions: names(fns, f => /\bcreated_by\b/i.test(f.s) && (/\btrips\b/i.test(f.s) || onTrips.has(f.n))),
    settlementFunctions: names(fns, f => /\bcreated_by\b/i.test(f.s) && (/\bsettlements\b/i.test(f.s) || onSettlements.has(f.n))),
    tripPolicies: pols.filter(p => /\bcreated_by\b/.test(p.e) && (p.t === 'trips' || /\btrips\b/.test(p.e))).map(p => `${p.t} | ${p.n}`).sort(),
    settlementPolicies: pols.filter(p => /\bcreated_by\b/.test(p.e) && p.t === 'settlements').map(p => `${p.t} | ${p.n}`).sort(),
  }
}
// `gone`: the direct-write rule the money lockdown drops
const sweep = async (label, gone = []) => {
  const got = await found()
  if (process.env.CREATOR_TABLE) console.log(label, got)
  const want = list => Object.keys(list).filter(k => !gone.includes(k)).sort()
  eq(`sweep ${label}: functions naming the maker`, got.tripFunctions, want(TRIP_FUNCTIONS))
  eq(`sweep ${label}: rules naming the maker`, got.tripPolicies, want(TRIP_POLICIES))
  eq(`sweep ${label}: functions naming a payment's writer`, got.settlementFunctions, want(SETTLEMENT_FUNCTIONS))
  eq(`sweep ${label}: rules naming a payment's writer`, got.settlementPolicies, want(SETTLEMENT_POLICIES))
}
for (const f of pending.filter(f => f.slice(0, 14) > LIVE_APPLIED && !f.includes('lockdown'))) eq(`then ${f}`, await apply(read('migrations/' + f)), null)
await sweep('after every migration')
await probe('after every migration')
// the sweep can fail: a rule that lets the maker in again is found
await own(`create policy creator_rule_probe on public.bookings for select to authenticated using (exists (select 1 from public.trips q where q.id = bookings.trip_id and q.created_by = auth.uid()))`)
eq('the sweep sees a maker rule under another alias', (await found()).tripPolicies.includes('bookings | creator_rule_probe'), true)
await own(`drop policy creator_rule_probe on public.bookings`)
// each lockdown's own rehearsal still passes on top of every later file, as on live, where this batch goes in first
for (const file of ['20261223160000_money_lockdown_rehearsal.sql', '20261224190000_last_step_users_column_lockdown_rehearsal.sql']) {
  const said = await rehearse(db, file)
  ok(`after every migration: ${file}: REHEARSAL PASS`, !!said && said.startsWith('REHEARSAL PASS'), said?.slice(0, 900))
}
const lockdown = async f => eq(`then ${f}`, await apply(`SET LOCAL money_lockdown.rehearsal = 'on';\nSET LOCAL users_lockdown.owner_said_yes = 'on';\n` + read('migrations/' + f)), null)
const [money, contacts] = ['money_lockdown', 'users_column_lockdown'].map(n => pending.find(f => f.includes(n)))
// the contacts step first, on its own: it must not bring back a clause on the creator or on a payment's writer
await lockdown(contacts)
await sweep('with the contacts lockdown alone')
// then the money lockdown, which drops the direct-write rule that is left
await lockdown(money)
await sweep('with both lockdowns', Object.keys(SETTLEMENT_POLICIES))
for (const state of ['removed', 'left', 'no row']) eq(`with both lockdowns: ${state} still reads and writes nothing`, { reads: await reads(MAKER, trips[state]), writes: await writes(MAKER, trips[state]) }, { reads: [], writes: [] })

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
