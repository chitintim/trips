// The public trips and invite code lock hotfix (20261223148000) on the database exactly as LIVE has it (through 20261223147000).
//   before : both attacks work (so the refusals below are not vacuous) and the pre-flight counts them
//   after  : refused; members read and write everything; a non-member gets the dashboard card and nothing else; the invite paths work
//   then   : rehearsal, rollback (the holes are back), apply again
// PUBLIC_HOTFIX_OFF=1 runs the "after" checks WITHOUT the migration, to see that they fail for the right reasons.
// PUBLIC_HOTFIX_LATER=1 (suite publichotfixlater) applies EVERY later migration in order after the hotfix and then runs the same "after" attack checks, and checks that the
// rollback and the hotfix itself refuse to run on top of them.
import fs from 'node:fs'
import path from 'node:path'
import { ROOT, U } from '../lib/base.mjs'
import { buildLiveDb, rehearse, migrations, LIVE_NEWEST } from '../lib/liveDb.mjs'
import { HOTFIX_AT } from '../lib/hotfixAt.mjs'
// A date written out goes stale: trips here are still to come whenever the suite runs (and May keeps London on summer time).
const NEXT_YEAR = new Date().getUTCFullYear() + 1

let pass = 0, fail = 0
const ok = (label, cond, extra) => { if (cond) pass++; else { fail++; console.log('FAIL', label, extra === undefined ? '' : JSON.stringify(extra).slice(0, 700)) } }
const eq = (label, got, want) => ok(label, JSON.stringify(got) === JSON.stringify(want), { got, want })
const read = f => fs.readFileSync(path.join(ROOT, 'supabase', f), 'utf8')
const HOTFIX = '20261223148000_public_trips_and_code_lock_hotfix'
const OFF = !!process.env.PUBLIC_HOTFIX_OFF
const LATER = !!process.env.PUBLIC_HOTFIX_LATER

const { db, problems } = await buildLiveDb()
eq('the stand-in builds', problems, [])
const reset = () => db.exec('RESET ROLE; SET search_path = public, extensions')
const apply = async sql => { try { await db.exec(`BEGIN;\n${sql}\n;COMMIT;`); await reset(); return null } catch (e) { await db.exec('ROLLBACK').catch(() => {}); await reset(); return e.message } }
for (const f of migrations().filter(f => f.slice(0, 14) > LIVE_NEWEST && f.slice(0, 14) <= '20261223147000')) eq(`${f} applies`, await apply(read('migrations/' + f)), null)

const claims = async (uid, ip) => {
  const c = uid === 'anon' ? { role: 'anon' } : uid === 'service' ? { role: 'service_role' } : uid ? { sub: uid, role: 'authenticated' } : null
  await db.query(`select set_config('request.jwt.claims', $1, false), set_config('request.jwt.claim.sub', $2, false), set_config('request.jwt.claim.role', $3, false), set_config('request.headers', $4, false)`,
    [c ? JSON.stringify(c) : '', c?.sub ?? '', c?.role ?? '', ip ? JSON.stringify({ 'cf-connecting-ip': ip }) : ''])
}
const own = async (sql, p) => { await reset(); await claims(null); return (await db.query(sql, p)).rows }
// one statement as PostgREST would run it: the database role, the token's claims and the request's address
const as = async (uid, sql, p, ip) => {
  await reset(); await claims(uid, ip)
  await db.exec(`SET ROLE ${uid === 'anon' ? 'anon' : uid === 'service' ? 'service_role' : 'authenticated'}`)
  try { const r = await db.query(sql, p); return { rows: r.rows, n: r.rows.length || r.affectedRows || 0 } } catch (e) { return { e, rows: [], n: 0 } } finally { await reset(); await claims(null) }
}
const code = r => r.e?.code ?? null
const preflight = async () => (await own(read(`rehearsal/${HOTFIX}_preflight.sql`)))[0]

const P = n => U(200 + n) // seeded people, on no trip together at the start
const O = P(2), M = P(3), S = P(4), L = P(5), R = P(6), J = P(7), K = P(8)
const make = async (who, over = {}) => {
  const r = await as(who, `select create_trip_v2($1::jsonb, null, $2) id`, [JSON.stringify({ name: 'Public trip', location: 'Nice', start_date: `${NEXT_YEAR}-05-01`, end_date: `${NEXT_YEAR}-05-05`, ...over }), crypto.randomUUID()])
  if (r.e) throw r.e
  return r.rows[0].id
}

// ---------------------------------------------------------------------------------------------------- a public trip with something in every table
const T = await make(O, { is_public: true })
await own(`insert into trip_participants(trip_id,user_id,role,confirmation_status,confirmation_note) values ($1,$2,'participant','confirmed','FAKE note'),($1,$3,'participant','pending',null),($1,$4,'participant','pending',null)`, [T, M, L, R])
await own(`update trip_participants set active=false, left_at=now() where trip_id=$1 and user_id=$2`, [T, L])
await own(`update trip_participants set active=false where trip_id=$1 and user_id=$2`, [T, R])
await own(`update trips set estimated_accommodation_cost=1234, accommodation_cost_currency='GBP', full_cost_link='https://example.invalid/FAKE', confirmation_message='FAKE door code 0000', confirmation_enabled=true, confirmation_deadline=now()+interval '30 days', chase_settings='{}', time_zone='Europe/Paris' where id=$1`, [T])
const id = () => crypto.randomUUID()
const [sec, opt, exp, line, act, stl, src, note] = Array.from({ length: 8 }, id)
const seeds = {
  bookings: [`insert into bookings(trip_id,title,confirmation_ref,booked_by,notes) values ($1,'Flat','FAKE-REF-123',$2,'FAKE key under mat')`, [T, O]],
  places: [`insert into places(trip_id,name,address) values ($1,'Flat','FAKE address')`, [T]],
  trip_notes: [`insert into trip_notes(id,trip_id,user_id,content) values ($1,$2,$3,'FAKE wifi password')`, [note, T, O]],
  activity_feed: [`insert into activity_feed(trip_id,actor,verb,entity,metadata) values ($1,$2,'probe','{}','{}')`, [T, O]],
  planning_sections: [`insert into planning_sections(id,trip_id,section_type,title) values ($1,$2,'activities','q')`, [sec, T]],
  options: [`insert into options(id,section_id,title) values ($1,$2,'o')`, [opt, sec]],
  option_votes: [`insert into option_votes(option_id,user_id) values ($1,$2)`, [opt, M]],
  selections: [`insert into selections(option_id,user_id) values ($1,$2)`, [opt, M]],
  comments: [`insert into comments(section_id,user_id,content) values ($1,$2,'c')`, [sec, M]],
  question_passes: [`insert into question_passes(section_id,user_id,kind) values ($1,$2,'no_preference')`, [sec, O]],
  reactions: [`insert into reactions(trip_id,user_id,option_id,emoji) values ($1,$2,$3,'x')`, [T, M, opt]],
  ai_proposals: [`insert into ai_proposals(trip_id,created_by,source_text,actions) values ($1,$2,'FAKE pasted text','[]')`, [T, O]],
  trip_actions: [`insert into trip_actions(id,trip_id,title,created_by,assigned_to) values ($1,$2,'todo',$3,$4)`, [act, T, O, M]],
  trip_action_completions: [`insert into trip_action_completions(action_id,user_id,trip_id) values ($1,$2,$3)`, [act, M, T]],
  trip_action_reminders: [`insert into trip_action_reminders(action_id,trip_id,user_id,stage) values ($1,$2,$3,'d1')`, [act, T, M]],
  trip_checklists: [`insert into trip_checklists(trip_id,title,created_by) values ($1,'c',$2)`, [T, O]],
  trip_timeline_events: [`insert into trip_timeline_events(trip_id,event_date,title,created_by) values ($1,'${NEXT_YEAR}-05-02','FAKE plan',$2)`, [T, O]],
  expenses: [`insert into expenses(id,trip_id,paid_by,amount,currency,description) values ($1,$2,$3,10,'GBP','dinner')`, [exp, T, O]],
  expense_splits: [`insert into expense_splits(expense_id,user_id,amount) values ($1,$2,5)`, [exp, M]],
  expense_line_items: [`insert into expense_line_items(id,expense_id,name_original,quantity,unit_price,subtotal,total_amount,line_number) values ($1,$2,'x',1,10,10,10,1)`, [line, exp]],
  expense_item_claims: [`insert into expense_item_claims(line_item_id,user_id,expense_id,quantity_claimed,amount_owed) values ($1,$2,$3,1,10)`, [line, M, exp]],
  settlements: [`insert into settlements(id,trip_id,from_user_id,to_user_id,amount,created_by,currency,settled_at) values ($1,$2,$3,$4,1,$3,'GBP',now())`, [stl, T, M, O]],
  trips_source: [`insert into trips(id,name,location,created_by,start_date,end_date) values ($1,'old','x',$2,current_date-20,current_date-10)`, [src, O]],
  settlement_carryovers: [`insert into settlement_carryovers(trip_id,source_trip_id,from_user_id,to_user_id,amount,currency,created_by) values ($1,$2,$3,$4,1,'GBP',$4)`, [T, src, M, O]],
  trip_chat_messages: [`insert into trip_chat_messages(trip_id,user_id,thread_user_id,role,content) values ($1,$2,$2,'user','private')`, [T, M]],
}
for (const [t, [sql, p]] of Object.entries(seeds)) { try { await own(sql, p) } catch (e) { fail++; console.log('FAIL seed', t, e.message) } }
const receipt = `${M}/receipt.jpg`
await own(`insert into storage.objects(bucket_id,name,owner) values ('receipts',$1,$2)`, [receipt, M])
await own(`update expenses set receipt_url=$2 where id=$1`, [exp, receipt]).catch(() => {})

const TABLES = (await own(`select c.relname t from pg_class c where c.relnamespace='public'::regnamespace and c.relkind in ('r','v','m','p') order by 1`)).map(r => r.t)
// tables that are not about a trip: whatever they show, a public trip is not in it
const GLOBAL = ['fx_rates', 'site_announcements', 'users']
const visible = async who => {
  const out = {}
  for (const t of TABLES) {
    if (GLOBAL.includes(t)) continue
    const r = await as(who, `select count(*)::int n from public.${t}`)
    if (!r.e && r.rows[0].n > 0) out[t] = r.rows[0].n
  }
  const st = await as(who, `select count(*)::int n from storage.objects where bucket_id='receipts'`)
  if (!st.e && st.rows[0].n > 0) out.storage_receipts = st.rows[0].n
  return out
}
const dash = async who => { const r = await as(who, `select my_dashboard() j`); if (r.e) throw r.e; return r.rows[0].j }
const card = async who => (await dash(who)).find(x => x.trip.id === T) ?? null

// ---------------------------------------------------------------------------------------------------- before: hole 1
let memberSees = await visible(M), organiserSees = await visible(O)
let memberCard = await card(M), organiserCard = await card(O)
const strangerBefore = await visible(S)
if (!OFF) {
  ok('BEFORE: a stranger reads the booking reference', (await as(S, `select confirmation_ref from bookings where trip_id=$1`, [T])).rows[0]?.confirmation_ref === 'FAKE-REF-123')
  eq('BEFORE: and the tables of the trip', Object.keys(strangerBefore).filter(t => t !== 'rate_limit_config').sort(),
    ['activity_feed', 'ai_proposals', 'bookings', 'places', 'reactions', 'settlement_carryovers', 'trip_action_completions', 'trip_action_reminders', 'trip_actions', 'trip_checklists', 'trip_notes', 'trip_participants', 'trips'])
  eq('BEFORE: a stranger writes a note on it', (await as(S, `insert into trip_notes(trip_id,user_id,content) values ($1,$2,'spam') returning 1`, [T, S])).n, 1)
  const before = await preflight()
  eq('pre-flight counts it', [Number(before.public_trips), Number(before.public_upcoming), Number(before.outsider_notes), before.roster_rule_is_public], [1, 1, 1, true])
  await own(`delete from trip_notes where user_id=$1`, [S])
}

// ---------------------------------------------------------------------------------------------------- before: hole 2 (signed out, a real code, twice)
const tripless = 'ABCDEF0123456789ABCD'
await own(`insert into invitations(code, created_by) values ($1,$2)`, [tripless, O])
const linkCode = (await as(O, `select code from create_trip_invitation($1)`, [T])).rows[0].code
const validate = async (c, ip, who = 'anon') => (await as(who, `select is_valid from validate_invitation_code($1)`, [c], ip)).rows[0]?.is_valid ?? null
const preview = async (c, ip) => (await as('anon', `select trip_name from get_invitation_preview($1)`, [c], ip)).rows.length
const ATTACKER = '203.0.113.9', INVITEE = '198.51.100.7'
if (!OFF) {
  for (let i = 0; i < 31; i++) await as('anon', `select log_invitation_attempt($1, false, 'x')`, [linkCode], ATTACKER)
  eq('BEFORE: written "failures" lock a live link out for everybody', [await preview(linkCode, INVITEE), await validate(linkCode, INVITEE)], [0, false])
  eq('pre-flight counts a locked code', [Number((await preflight()).locked_now), Number((await preflight()).client_written_failures)], [1, 31])
  await own(`delete from invitation_attempts`)
  for (let i = 0; i < 31; i++) await preview(tripless, ATTACKER)   // a good code with no trip is "not found" to the preview, and logged as a failure
  eq('BEFORE: the preview alone locks a good personal code', await validate(tripless, INVITEE), false)
  await own(`delete from invitation_attempts`)
  eq('the rehearsal passes', ((await rehearse(db, `${HOTFIX}_rehearsal.sql`)) ?? '').slice(0, 14), 'REHEARSAL PASS')
  eq('... and left nothing', [(await preflight()).roster_rule_is_public, Number((await preflight()).locked_now)], [true, 0])
  eq('the migration applies', await apply(read(`migrations/${HOTFIX}.sql`)), null)
  eq('the migration applies again', await apply(read(`migrations/${HOTFIX}.sql`)), null)
}

// everything a release step could change
const catalogue = async () => (await own(`select 'function ' || p.oid::regprocedure::text || ' ' || md5(prosrc) || ' ' || coalesce((select string_agg(x::text, ',' order by x::text) from unnest(proacl) x), '') l from pg_proc p where pronamespace='public'::regnamespace
  union all select 'policy ' || tablename || ' ' || policyname || ' ' || coalesce(qual,'') || coalesce(with_check,'') from pg_policies
  union all select 'applied ' || version from supabase_migrations.schema_migrations order by 1`)).map(r => r.l)
const runFile = async file => {
  let m = null
  try { await db.exec(read(file)) } catch (e) { m = e.message }
  await db.exec('ROLLBACK').catch(() => {})
  await reset(); await claims(null)
  return m
}
const record = version => own(`insert into supabase_migrations.schema_migrations (version, name) values ($1, 'test') on conflict do nothing`, [version])
const rollbackRefuses = async (label, why) => {
  const before = await catalogue()
  const m = await runFile(`rehearsal/${HOTFIX}_rollback.sql`)
  ok(`${label}: the rollback refuses`, why.test(m ?? '') && /Nothing was changed/.test(m ?? ''), m)
  eq(`${label}: and nothing changed`, await catalogue(), before)
}

if (LATER) {
  const later = migrations().filter(f => f.slice(0, 14) > HOTFIX.slice(0, 14))
  const settings = `SET LOCAL money_lockdown.rehearsal = 'on';\nSET LOCAL users_lockdown.owner_said_yes = 'on';\n${HOTFIX_AT}`
  for (const f of later) eq(`later: ${f} applies`, await apply(settings + read('migrations/' + f)), null)
  await rollbackRefuses('later, not yet recorded', /my_dashboard\(\) is not the body this hotfix left/)
  await record(HOTFIX.slice(0, 14))
  for (const f of later) await record(f.slice(0, 14))
  await rollbackRefuses('later, recorded', /20261224090000 or later is recorded/)
  const before = await catalogue()
  const again = await apply(read(`migrations/${HOTFIX}.sql`))
  ok('later: the hotfix itself refuses to run again', /is not the version this was written from/.test(again ?? ''), again)
  eq('later: and nothing changed', await catalogue(), before)
  eq('later: no row rule reads is_public', (await own(`select tablename, policyname from pg_policies where coalesce(qual,'') || coalesce(with_check,'') ~ 'is_public'`)), [])
  // what each may see on the finished shape (the later migrations change what a member is shown; what a stranger is shown is checked below, unchanged)
  memberSees = await visible(M); organiserSees = await visible(O)
  memberCard = await card(M); organiserCard = await card(O)
}

// ---------------------------------------------------------------------------------------------------- after: hole 1
eq('a stranger sees no row of anything on the public trip', Object.keys(await visible(S)).filter(t => t !== 'rate_limit_config'), [])
eq('a removed person sees only their own roster row', await visible(R).then(v => Object.keys(v).filter(t => t !== 'rate_limit_config')), ['trip_participants'])
eq('signed out sees nothing', await visible('anon'), {})
eq('the organiser sees exactly what they saw', await visible(O), organiserSees)
eq('a member sees exactly what they saw', await visible(M), memberSees)
ok('... which includes the booking and the plan', memberSees.bookings === 1 && memberSees.trip_timeline_events === 1 && memberSees.expenses === 1 && memberSees.trip_notes === 1, memberSees)
eq('member and organiser dashboards are unchanged', [await card(M), await card(O)], [memberCard, organiserCard])

const writes = {
  note: [`insert into trip_notes(trip_id,user_id,content) values ($1,$2,'spam')`, [T, S]],
  activity: [`insert into activity_feed(trip_id,actor,verb,entity,metadata) values ($1,$2,'x','{}','{}')`, [T, S]],
  reaction: [`insert into reactions(trip_id,user_id,option_id,emoji) values ($1,$2,$3,'x')`, [T, S, opt]],
  booking: [`insert into bookings(trip_id,title,booked_by) values ($1,'x',$2)`, [T, S]],
  place: [`insert into places(trip_id,name) values ($1,'x')`, [T]],
  todo: [`insert into trip_actions(trip_id,title,created_by) values ($1,'x',$2)`, [T, S]],
  tick: [`insert into trip_action_completions(action_id,user_id,trip_id) values ($1,$2,$3)`, [act, S, T]],
  checklist: [`insert into trip_checklists(trip_id,title,created_by) values ($1,'x',$2)`, [T, S]],
  suggestion: [`insert into ai_proposals(trip_id,created_by,actions) values ($1,$2,'[]')`, [T, S]],
  vote: [`insert into option_votes(option_id,user_id) values ($1,$2)`, [opt, S]],
  choice: [`insert into selections(option_id,user_id) values ($1,$2)`, [opt, S]],
  comment: [`insert into comments(section_id,user_id,content) values ($1,$2,'x')`, [sec, S]],
  expense: [`insert into expenses(trip_id,paid_by,amount,currency,description) values ($1,$2,1,'GBP','x')`, [T, S]],
  join: [`insert into trip_participants(trip_id,user_id,role) values ($1,$2,'participant')`, [T, S]],
}
// after the money lockdown (LATER) a direct money write is refused by its trigger ("out of date", P0001) before any row rule is asked
const refusal = name => LATER && name === 'expense' ? 'P0001' : '42501'
for (const [name, [sql, p]] of Object.entries(writes)) eq(`a stranger cannot write: ${name}`, code(await as(S, sql, p)), refusal(name))
for (const [name, sql] of Object.entries({
  trip: `update trips set name='x' where id=$1`, note: `update trip_notes set content='x' where trip_id=$1`, booking: `delete from bookings where trip_id=$1`, reply: `update trip_participants set confirmation_status='declined' where trip_id=$1`,
})) eq(`a stranger changes nothing: ${name}`, (await as(S, sql, [T])).n, 0)
const theirs = await make(S, { name: 'theirs' })
await own(`insert into trip_participants(trip_id,user_id,role) values ($1,$2,'participant')`, [theirs, M])
eq('a stranger cannot carry a balance out of the public trip', code(await as(S, `insert into settlement_carryovers(trip_id,source_trip_id,from_user_id,to_user_id,amount,currency,created_by) values ($1,$2,$3,$4,999,'GBP',$4)`, [theirs, T, M, S])), LATER ? 'P0001' : '42501')
if (LATER) {
  // ... so ask the function that is then the only way in
  const r = await as(S, `select add_settlement_carryover($1,$2,$3,$4,999,'GBP')`, [theirs, T, M, S])
  ok('a stranger cannot carry a balance out of the public trip through the function either', !!r.e && !/does not exist/.test(r.e.message), r.e?.message ?? r.rows)
}

// every function a signed-in person can call with a trip id: a stranger gets no content of the trip out of any of them
const fns = await own(`select p.proname, p.pronargs, pg_get_function_identity_arguments(p.oid) a from pg_proc p where p.pronamespace='public'::regnamespace and p.prokind='f' and has_function_privilege('authenticated', p.oid,'execute') and p.prorettype<>'trigger'::regtype
  and p.pronargs - p.pronargdefaults <= 1 and p.proargtypes[0] = 'uuid'::regtype order by 1`)
const leaks = []
for (const f of fns) {
  const r = await as(S, `select to_jsonb(x) j from public.${f.proname}($1) x`, [T])
  if (!r.e && /FAKE|Public trip|Nice/.test(JSON.stringify(r.rows))) leaks.push(f.proname)
}
eq('no function answers a stranger with the trip\'s content', leaks, [])

const c = await card(S)
eq('the non-member card: exactly these columns of the trip', c && Object.keys(c.trip).sort(), ['confirmation_deadline', 'confirmation_enabled', 'end_date', 'id', 'is_public', 'location', 'name', 'start_date', 'status', 'time_zone'])
eq('... and these counts', c && [c.is_member, c.my_role, c.going, c.participant_count, c.invited, c.attention, c.capacity, c.trip.name, c.trip.location, c.trip.is_public], [false, null, memberCard.going, memberCard.participant_count, 0, 0, null, 'Public trip', 'Nice', true])
eq('the whole dashboard has no secret in it', /FAKE/.test(JSON.stringify(await dash(S))), false)
eq('a removed person gets the card, as on live', !!(await card(R)), true)
eq('somebody who LEFT does not, as on live', await card(L), null)
eq('the card appears once for a member and for the site admin', [(await dash(M)).filter(x => x.trip.id === T).length, (await dash(U(10))).filter(x => x.trip.id === T).length], [1, 1])
eq('signed out has no dashboard', code(await as('anon', `select my_dashboard()`)), '42501')
await own(`update trips set start_date=current_date-1, end_date=current_date+3 where id=$1`, [T])
eq('a public trip that has started is not listed (the app never listed it)', await card(S), null)
await own(`update trips set start_date='${NEXT_YEAR}-05-01', end_date='${NEXT_YEAR}-05-05', is_public=false where id=$1`, [T])
eq('a private trip is not listed', await card(S), null)
await own(`update trips set is_public=true where id=$1`, [T])

// the members still write
for (const [name, sql, p] of [
  ['note', `insert into trip_notes(trip_id,user_id,content) values ($1,$2,'mine')`, [T, M]],
  ['reaction', `insert into reactions(trip_id,user_id,option_id,emoji) values ($1,$2,$3,'y')`, [T, M, opt]],
  ['todo', `insert into trip_actions(trip_id,title,created_by) values ($1,'x',$2)`, [T, M]],
  ['expense', `insert into expenses(trip_id,paid_by,amount,currency,description) values ($1,$2,1,'GBP','x')`, [T, M]],
  ['reply', `update trip_participants set confirmation_status='interested' where trip_id=$1 and user_id=$2`, [T, M]],
]) {
  const said = (await as(M, sql, p)).e?.message ?? null
  if (LATER && name === 'expense') ok('after the lockdown a member writes money only through the functions', /out of date/.test(said ?? ''), said)
  else eq(`a member writes: ${name}`, said, null)
}

// ---------------------------------------------------------------------------------------------------- after: hole 2
await own(`delete from invitation_attempts`)
eq('writing failures is closed, signed out and in', [code(await as('anon', `select log_invitation_attempt($1,false,'x')`, [linkCode], ATTACKER)), code(await as(S, `select log_invitation_attempt($1,false,'x')`, [linkCode], ATTACKER))], ['42501', '42501'])
for (let i = 0; i < 40; i++) await preview(tripless, ATTACKER)
eq('40 previews of a good personal code: it still works for its invitee', await validate(tripless, INVITEE), true)
eq('... and the attacker\'s own address is now locked, even for a good code', [await validate(tripless, ATTACKER), await preview(linkCode, ATTACKER)], [false, 0])
eq('... while the invitee previews the link', await preview(linkCode, INVITEE), 1)
eq('... the failures carry the caller\'s address, at most 31 of them', (await own(`select count(*)::int n, count(distinct host(ip_address))::int a, min(host(ip_address)) ip from invitation_attempts`))[0], { n: 31, a: 1, ip: ATTACKER })
await own(`delete from invitation_attempts`)
for (let i = 0; i < 31; i++) await validate('WRONG' + i, ATTACKER)
eq('31 wrong guesses of OTHER codes lock that address', [await validate(linkCode, ATTACKER), await validate(linkCode, INVITEE)], [false, true])
eq('... and a signed-in person at that address', code(await as(J, `select join_trip_via_link($1)`, [linkCode], ATTACKER)), '22023')
eq('... but not the server (the sign-up function)', (await as('service', `select invitation_code_locked_out($1) l`, [linkCode], ATTACKER)).rows[0].l, false)
await own(`update invitation_attempts set created_at = now() - interval '16 minutes'`)
eq('... and only for 15 minutes', await validate(linkCode, ATTACKER), true)
if (!OFF) eq('a header the caller writes is not an address', (await (async () => { await reset(); await claims('anon'); await db.query(`select set_config('request.headers', '{"x-forwarded-for":"198.51.100.7"}', false)`); const r = await db.query(`select public._request_ip() i`); await claims(null); return r.rows[0].i })()), null)
eq('join by link', (await as(J, `select join_trip_via_link($1)`, [linkCode], INVITEE)).e?.message ?? null, null)
const t2 = await make(O, { name: 'second' })
await own(`insert into invitations(trip_id, created_by, code) values ($1,$2,'HOTFIXSINGLE00000001')`, [t2, O])
eq('redeem a single-use code', (await as(K, `select redeem_invitation('HOTFIXSINGLE00000001')`, [], INVITEE)).e?.message ?? null, null)
eq('a person who just joined reads the trip', (await as(J, `select confirmation_ref from bookings where trip_id=$1`, [T])).n, 1)

// ---------------------------------------------------------------------------------------------------- rollback, then again
if (!OFF && !LATER) {
  await record(HOTFIX.slice(0, 14))
  let m = null
  try { await db.exec(read(`rehearsal/${HOTFIX}_rollback.sql`)) } catch (e) { m = e.message; await db.exec('ROLLBACK').catch(() => {}) }
  await reset(); await claims(null)
  eq('the rollback runs', m, null)
  eq('... and restores the old rules', [(await preflight()).roster_rule_is_public, (await as(P(9), `select 1 from bookings where trip_id=$1`, [T])).n, (await own(`select md5(prosrc) m from pg_proc where oid='public.my_dashboard()'::regprocedure`))[0].m], [true, 1, '67412c9d721dedd3b51d931650559fb7'])
  eq('... the four function bodies are live\'s', (await own(`select string_agg(md5(prosrc), ',' order by proname) s from pg_proc where pronamespace='public'::regnamespace and proname in ('can_view_trip','invitation_code_locked_out','log_invitation_probe','my_dashboard')`))[0].s,
    'c8a5ce71d06d0bcbe2e32861761b2558,00cd229f992e77b106e36ac1bb037a56,ad153544e830ffceb703f2119beb67d0,67412c9d721dedd3b51d931650559fb7')
  eq('the migration applies after the rollback', await apply(read(`migrations/${HOTFIX}.sql`)), null)
  eq('... closed again', (await as(P(9), `select 1 from bookings where trip_id=$1`, [T])).n, 0)
  // with anything of the fourth batch on record the rollback must not run, whichever file it was
  for (const v of ['20261224090000', '20261224140000']) {
    await record(v)
    await rollbackRefuses(`${v} on record`, /20261224090000 or later is recorded/)
    await own(`delete from supabase_migrations.schema_migrations where version = $1`, [v])
  }
  // part A of the money work does not touch what the hotfix wrote: it does not block the rollback
  await record('20261223150000')
  eq('with only an earlier step on record the rollback still runs', await runFile(`rehearsal/${HOTFIX}_rollback.sql`), null)
}

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
