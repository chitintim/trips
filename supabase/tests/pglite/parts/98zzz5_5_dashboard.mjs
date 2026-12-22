// ======================================================================================================================================
// DASHBOARD (20261222130000, W3-D): my_dashboard(). Named so it sorts BEFORE 98zzz6_combined_grants.mjs: that part proves every RPC the app calls exists and is granted, and
// the front end calls my_dashboard, so this migration has to be on the shared database by then. The migration only ADDS a function, so it leaves the database valid for the parts after it.
// Stubs it needs (created here, IF NOT EXISTS): the planning / claims / to-do tables and columns the function reads, and row security on trips as live has it.
// ======================================================================================================================================
{
  const MIGD = M + '20261222130000_dashboard_rpc.sql'
  const q1d = async (sql, params) => (await db.query(sql, params)).rows[0]
  const qad = async (sql, params) => (await db.query(sql, params)).rows
  const owner = async (sql, params) => { await jwt(null); return params ? db.query(sql, params) : db.exec(sql) }   // one statement with parameters, or a script without
  const tid = n => `10000000-0000-0000-0000-0000009501${String(n).padStart(2, '0')}`
  const X1 = tid(1), X2 = tid(2), X3 = tid(3), X4 = tid(4)
  const UA = U(9501), UB = U(9502), UC = U(9503), UD = U(9504)   // A organises X1, X2, X4 · B is a plain participant · C is a stranger · D has a private trip of their own (X3)
  const sid = n => `20000000-0000-0000-0000-0000009501${String(n).padStart(2, '0')}`
  const oid = n => `30000000-0000-0000-0000-000000950${String(n).padStart(3, '0')}`
  const eid = n => `40000000-0000-0000-0000-0000009501${String(n).padStart(2, '0')}`

  // ---- stubs: what the function reads that the shared test database may not have yet
  await owner(`
    DO $s$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'trip_status') THEN CREATE TYPE trip_status AS ENUM ('gathering_interest','confirming_participants','booking_details','booked_awaiting_departure','trip_ongoing','trip_completed'); END IF;
    END $s$;
    ALTER TABLE trips ADD COLUMN IF NOT EXISTS status trip_status NOT NULL DEFAULT 'gathering_interest', ADD COLUMN IF NOT EXISTS capacity_limit integer, ADD COLUMN IF NOT EXISTS confirmation_deadline timestamptz,
      ADD COLUMN IF NOT EXISTS is_public boolean NOT NULL DEFAULT false, ADD COLUMN IF NOT EXISTS location text;
    ALTER TABLE expenses ADD COLUMN IF NOT EXISTS claims_sent_at timestamptz, ADD COLUMN IF NOT EXISTS claims_closed_at timestamptz, ADD COLUMN IF NOT EXISTS claim_deadline timestamptz;
    ALTER TABLE planning_sections ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'not_started', ADD COLUMN IF NOT EXISTS vote_deadline timestamptz, ADD COLUMN IF NOT EXISTS metadata jsonb DEFAULT '{}'::jsonb;
    CREATE TABLE IF NOT EXISTS selections (id uuid primary key default gen_random_uuid(), option_id uuid not null references options(id) on delete cascade, user_id uuid not null);
    CREATE TABLE IF NOT EXISTS question_passes (section_id uuid not null, user_id uuid not null, kind text not null default 'no_preference', created_at timestamptz not null default now());
    CREATE TABLE IF NOT EXISTS expense_claim_responses (expense_id uuid not null, user_id uuid not null, response text not null, responded_at timestamptz not null default now());
    ALTER TABLE trip_actions ADD COLUMN IF NOT EXISTS title text NOT NULL DEFAULT 'todo', ADD COLUMN IF NOT EXISTS created_by uuid, ADD COLUMN IF NOT EXISTS deadline_kind text NOT NULL DEFAULT 'fixed', ADD COLUMN IF NOT EXISTS due_date date;
    GRANT ALL ON ALL TABLES IN SCHEMA public TO anon, authenticated, service_role;
  `)
  // trips are readable by people who can view them, as on live (policy name and body as in the baseline); the earlier parts left row security off on trips
  await owner(`ALTER TABLE trips ENABLE ROW LEVEL SECURITY; DROP POLICY IF EXISTS "Users can view trips they participate in" ON trips; CREATE POLICY "Users can view trips they participate in" ON trips FOR SELECT USING (can_view_trip(id, auth.uid()))`)

  // ---- pre-flight: the plain checks the preflight file runs say "absent" before the apply
  const PRE = fs.readFileSync(path.join(ROOT, 'supabase/rehearsal/20261222130000_dashboard_rpc_preflight.sql'), 'utf8')
  {
    const results = await db.exec(PRE)
    const sel = (Array.isArray(results) ? results : [results]).filter(r => r?.rows)
    eq('preflight A (pre-apply): the function is absent and nothing else has its name', [Number(sel[0].rows[0].a_my_dashboard), Number(sel[0].rows[0].b_other_signature)], [0, 0])
    eq('preflight B: no column is missing', sel[1].rows, [])
    eq('preflight C: no table is missing', sel[2].rows, [])
    eq('preflight D: both indexes are reported, neither built yet', sel[3].rows.map(r => [r.index_name, r.exists]), [['idx_notifications_user_id', false], ['idx_trip_chat_messages_user_id', false]])
    ok('preflight E: row counts come back', Number(sel[4].rows[0].notifications_rows) >= 0)
  }

  // ---- the apply refuses a wrong state, loudly, and leaves nothing behind
  const bad = async (label, setup, want, undo) => {
    await owner(setup)
    let msg = null
    try { await db.exec(fs.readFileSync(MIGD, 'utf8')) } catch (e) { msg = e.message }
    await owner(undo)
    ok(label, !!msg && msg.includes(want), msg)
  }
  await bad('pre-flight: a missing table -> clear failure', 'ALTER TABLE question_passes RENAME TO question_passes_x', 'tables are missing', 'ALTER TABLE question_passes_x RENAME TO question_passes')
  await bad('pre-flight: a missing column -> clear failure', 'ALTER TABLE trips RENAME COLUMN capacity_limit TO capacity_limit_x', 'columns are missing', 'ALTER TABLE trips RENAME COLUMN capacity_limit_x TO capacity_limit')
  await bad('pre-flight: my_dashboard taken with another signature -> clear failure', 'CREATE FUNCTION my_dashboard(a int) RETURNS int LANGUAGE sql AS $$ select 1 $$', 'different signature', 'DROP FUNCTION my_dashboard(int)')
  eq('nothing was created by the failed pre-flights', await qad(`select proname from pg_proc where pronamespace='public'::regnamespace and proname='my_dashboard'`), [])

  // ---- apply it (WITHOUT the two indexes: it must work and only say so)
  const colsBefore = JSON.stringify(await qad(`select table_name, column_name from information_schema.columns where table_schema='public' order by 1, 2`))
  await owner(fs.readFileSync(MIGD, 'utf8'))
  ok('the migration applies with neither index built (it only notices)', (await q1d(`select count(*)::int n from pg_class where relname in ('idx_notifications_user_id','idx_trip_chat_messages_user_id')`)).n === 0)
  eq('no table or column changed', JSON.stringify(await qad(`select table_name, column_name from information_schema.columns where table_schema='public' order by 1, 2`)), colsBefore)

  // ---- the two indexes: the concurrent script holds exactly the two statements; its plain form builds on the test database
  {
    const conc = fs.readFileSync(path.join(ROOT, 'supabase/rehearsal/20261222130000_dashboard_indexes_concurrent.sql'), 'utf8')
    const stmts = [...conc.matchAll(/^CREATE INDEX CONCURRENTLY IF NOT EXISTS [^;]+;/gm)].map(m => m[0])
    eq('the concurrent script has exactly the two index statements', stmts.map(s => /IF NOT EXISTS (\S+) ON (\S+) \((\w+)\)/.exec(s).slice(1)),
      [['idx_notifications_user_id', 'public.notifications', 'user_id'], ['idx_trip_chat_messages_user_id', 'public.trip_chat_messages', 'user_id']])
    for (const s of stmts) await owner(s.replace('CONCURRENTLY ', ''))
    eq('both indexes are built and valid (plain form on the test database)', await qad(`select c.relname n, i.indisvalid v, i.indisready r from pg_index i join pg_class c on c.oid=i.indexrelid where c.relname in ('idx_notifications_user_id','idx_trip_chat_messages_user_id') order by 1`),
      [{ n: 'idx_notifications_user_id', v: true, r: true }, { n: 'idx_trip_chat_messages_user_id', v: true, r: true }])
    for (const s of stmts) await owner(s.replace('CONCURRENTLY ', ''))   // IF NOT EXISTS: running it again is harmless
    ok('every statement of the concurrent script is alone on its line group (nothing to run inside a transaction together)', !/BEGIN|COMMIT/i.test(conc.replace(/--.*$/gm, '')))
    await owner(fs.readFileSync(MIGD, 'utf8'))   // with the indexes present the closing check stays silent and the migration still applies
  }

  // ---- fixtures
  await owner(`insert into users(id, full_name, first_name) values ($1,'Dash A','A'), ($2,'Dash B','B'), ($3,'Dash C','C'), ($4,'Dash D','D') on conflict do nothing`, [UA, UB, UC, UD])
  await owner(`insert into trips(id, name, created_by, start_date, end_date, confirmation_enabled, is_public, capacity_limit, location) values
      ($1,'Dash private',$5, current_date + 30, current_date + 33, true, false, 6, 'nowhere'),
      ($2,'Dash public', $5, current_date + 60, current_date + 62, false, true, null, 'nowhere'),
      ($3,'Dash theirs', $6, current_date + 10, current_date + 12, false, false, null, 'nowhere'),
      ($4,'Dash frozen', $5, current_date + 90, current_date + 92, false, false, null, 'nowhere')`, [X1, X2, X3, X4, UA, UD])
  await owner(`update trips set status='booked_awaiting_departure', settlement_snapshot='{"transactions":[]}' where id=$1`, [X4])
  await owner(`insert into trip_participants(trip_id, user_id, role, active, confirmation_status) values
      ($1,$5,'organizer',true,'confirmed'), ($1,$6,'participant',true,'pending'), ($1,$7,'participant',true,'confirmed'),
      ($2,$5,'organizer',true,'confirmed'), ($3,$7,'organizer',true,'confirmed'), ($4,$5,'organizer',true,'confirmed'), ($4,$6,'participant',true,'confirmed')`, [X1, X2, X3, X4, UA, UB, UD])
  // questions on X1 (S1 and S7 are the ones B owes an answer to)
  const sec = async (n, over = {}) => {
    await owner(`insert into planning_sections(id, trip_id, section_type, title, status, vote_deadline, metadata) values ($1,$2,'accommodation',$3,$4,$5,$6::jsonb)`,
      [sid(n), X1, 'Q' + n, over.status ?? 'not_started', over.deadline ?? null, JSON.stringify(over.meta ?? {})])
    const opts = over.options ?? ['proposed']
    for (let i = 0; i < opts.length; i++) await owner(`insert into options(id, section_id, title, status) values ($1,$2,$3,$4)`, [oid(n * 10 + i), sid(n), 'o' + i, opts[i]])
  }
  await sec(1)                                                                  // open: counts
  await sec(2, { meta: { ideas_bucket: true } })                                // the Ideas list: never
  await sec(3, { status: 'completed' })                                         // decided
  await sec(4, { deadline: '2020-01-01T00:00:00Z' })                            // reply-by passed
  await sec(5, { options: ['cancelled'] })                                      // nothing live to answer
  await sec(6, { options: ['proposed', 'booked'] })                             // group question with a booked option: decided
  await sec(7, { options: ['proposed', 'booked'], meta: { decision_shape: 'personal' } })   // own-choice question: a booked option never closes it: counts
  await sec(8); await sec(9); await sec(10)                                     // B answers these three in three different ways
  await owner(`insert into option_votes(option_id, user_id) values ($1,$2)`, [oid(80), UB])
  await owner(`insert into question_passes(section_id, user_id) values ($1,$2)`, [sid(9), UB])
  await owner(`insert into selections(option_id, user_id) values ($1,$2)`, [oid(100), UB])
  // A has answered every open question (selections), so nothing is owed by the organiser
  for (const n of [1, 7, 8, 9, 10]) await owner(`insert into selections(option_id, user_id) values ($1,$2)`, [oid(n * 10), UA])
  // to-dos: B has one overdue (counts), one due tomorrow, one done, one "before the trip" on a trip that has not started; A has one overdue on X2; and a zone check on X2 (below)
  await owner(`insert into trip_actions(trip_id, title, created_by, assigned_to, deadline_kind, due_date, completed_at) values
      ($1,'overdue',$3,$4,'fixed', current_date - 3, null), ($1,'tomorrow',$3,$4,'fixed', current_date + 1, null), ($1,'done',$3,$4,'fixed', current_date - 3, now()),
      ($1,'before trip',$3,$4,'before_trip', null, null), ($1,'not mine',$3,$3,'fixed', current_date + 5, null), ($2,'A overdue',$3,$3,'fixed', current_date - 1, null)`, [X1, X2, UA, UB])
  // receipts on X1 (E1 is the only one B owes a look at)
  const exp = async (n, over = {}) => owner(`insert into expenses(id, trip_id, paid_by, amount, currency, description, status, ai_parsed, participant_ids, claims_sent_at, claims_closed_at, claim_deadline)
      values ($1,$2,$3,10,'EUR',$4,$5,true,$6,$7,$8,$9)`, [eid(n), X1, over.paidBy ?? UA, 'receipt' + n, over.status ?? 'unallocated', over.people ?? null, over.sent === null ? null : new Date().toISOString(), over.closed ?? null, over.deadline ?? null])
  await exp(1)
  await exp(2, { closed: new Date().toISOString() })
  await exp(3, { deadline: '2020-01-01T00:00:00Z' })
  await exp(4)
  await owner(`insert into expense_claim_responses(expense_id, user_id, response) values ($1,$2,'done')`, [eid(4), UB])
  await exp(5, { paidBy: UB, people: [UB, UD] })
  await exp(6, { people: [UA, UD] })
  await exp(7, { status: 'allocated' })
  await exp(8, { sent: null })
  // payments on the frozen trip X4: B owes A (counts for B), A has marked one paid to B (B must confirm: counts for B), one is done (counts for nobody)
  await owner(`insert into settlements(trip_id, from_user_id, to_user_id, amount, settled_at, created_by, status, currency) values
      ($1,$3,$2,5, now(), $2, 'suggested','GBP'), ($1,$2,$3,7, now(), $2, 'marked_paid','GBP'), ($1,$2,$3,9, now(), $2, 'confirmed','GBP')`, [X4, UA, UB])

  const dash = async u => { const r = await call(u, `select my_dashboard() j`); return r.e ? { e: r.e } : { rows: r.r.j } }
  const find = (rows, id) => rows.find(x => x.trip.id === id)
  const att = (rows, id) => find(rows, id)?.attention

  // ---- shape, order, counts
  const A = await dash(1 * 0 + 9501)
  ok('A: the call works', !A.e && Array.isArray(A.rows), A.e?.message)
  eq('A: sees their three trips and not the private trip of someone else (X3)', A.rows.filter(r => [X1, X2, X3, X4].includes(r.trip.id)).map(r => r.trip.id).sort(), [X1, X2, X4].sort())
  eq('A: newest start first', A.rows.filter(r => [X1, X2, X4].includes(r.trip.id)).map(r => r.trip.id), [X4, X2, X1])
  { const e = find(A.rows, X1)
    eq('A on X1: role, member, counts, capacity', [e.my_role, e.is_member, e.going, e.invited, e.participant_count, e.capacity], ['organizer', true, 2, 1, 3, 6])
    ok('A on X1: the whole trips row comes back (an old select * has nothing the new one lacks)', ['id', 'name', 'start_date', 'time_zone', 'settlement_snapshot', 'capacity_limit', 'confirmation_enabled', 'is_public'].every(k => k in e.trip), Object.keys(e.trip))
    eq('A: capacity is null when the trip has none', find(A.rows, X2).capacity, null) }
  eq('A: attention: nothing on X1 (answered everything, confirmed), 1 overdue to-do on X2, nothing on X4', [att(A.rows, X1), att(A.rows, X2), att(A.rows, X4)], [0, 1, 0])

  // ---- each component counted once, for the right person: B on X1 = reply 1 + questions 2 + overdue to-do 1 + receipts 1
  const B = await dash(9502)
  eq('B: sees X1 and X4 only (never X2/X3 as a member)', B.rows.filter(r => r.is_member).map(r => r.trip.id).sort(), [X1, X4].sort())
  eq('B on X1: 5 = reply (1) + open questions S1, S7 (2) + overdue to-do (1) + open receipt E1 (1)', att(B.rows, X1), 5)
  eq('B on X4 (frozen): 2 = a payment to make + a payment to confirm; the done one is not counted', att(B.rows, X4), 2)
  eq('A on X4: the payments are B\'s: nothing for A', att(A.rows, X4), 0)
  { const e = find(B.rows, X1); eq('B on X1: role and counts', [e.my_role, e.is_member, e.participant_count], ['participant', true, 3]) }

  // ---- mutating one thing changes only its own piece
  const bump = async (label, sql, params, want) => { for (const one of sql.split(';').filter(x => x.trim())) await owner(one, params.slice(0, (one.match(/\$\d/g) ?? []).length ? Math.max(...(one.match(/\$(\d)/g)).map(m => +m[1])) : 0)); eq(label, att((await dash(9502)).rows, X1), want) }
  await bump('B answers S1 (a choice): -1', `insert into selections(option_id, user_id) values ($1,$2)`, [oid(10), UB], 4)
  await bump('B says "no preference" on S7: -1', `insert into question_passes(section_id, user_id) values ($1,$2)`, [sid(7), UB], 3)
  await bump('B replies yes to the RSVP: -1', `update trip_participants set confirmation_status='confirmed' where trip_id=$1 and user_id=$2`, [X1, UB], 2)
  await bump('the overdue to-do is done: -1', `update trip_actions set completed_at = now() where trip_id=$1 and title='overdue'`, [X1], 1)
  await bump('B claims from E1: -1', `insert into expense_claim_responses(expense_id, user_id, response) values ($1,$2,'done')`, [eid(1), UB], 0)
  await bump('an interested person with a reply-by date is asked again: +1', `update trip_participants set confirmation_status='interested' where trip_id=$1 and user_id=$2`, [X1, UB], 0)   // no reply-by date set yet: not asked
  await bump('...and with the date set: +1', `update trips set confirmation_deadline = now() + interval '5 days' where id=$1`, [X1], 1)
  await bump('bookings have started: the reply is no longer asked', `update trips set status='booked_awaiting_departure' where id=$1`, [X1], 0)
  await bump('back to gathering and B declines: the reply and the questions are not asked', `update trips set status='gathering_interest' where id=$1; update trip_participants set confirmation_status='declined' where trip_id=$1 and user_id=$2`, [X1, UB], 0)
  await owner(`update trip_participants set confirmation_status='pending' where trip_id=$1 and user_id=$2`, [X1, UB])
  await owner(`update trip_actions set completed_at=null where trip_id=$1 and title='overdue'`, [X1])
  await bump('a finished trip asks for no reply and no answers: only the overdue to-do is left', `update trips set status='trip_completed' where id=$1`, [X1], 1)
  await owner(`update trips set status='gathering_interest' where id=$1`, [X1])

  // ---- "today" is on the trip's own clock: a to-do due today THERE is not overdue, whatever London says
  await owner(`update trips set time_zone='Etc/GMT+12' where id=$1`, [X2])
  await owner(`delete from trip_actions where trip_id=$1`, [X2])
  await owner(`insert into trip_actions(trip_id, title, created_by, assigned_to, deadline_kind, due_date) values ($1,'due today there',$2,$2,'fixed', (now() AT TIME ZONE 'Etc/GMT+12')::date)`, [X2, UA])
  eq('a to-do due today on the trip\'s clock is not overdue', att((await dash(9501)).rows, X2), 0)
  await owner(`update trip_actions set due_date = (now() AT TIME ZONE 'Etc/GMT+12')::date - 1 where trip_id=$1`, [X2])
  eq('...and one day earlier is', att((await dash(9501)).rows, X2), 1)
  await owner(`update trips set time_zone=null where id=$1`, [X2])

  // ---- who sees what (row security as the caller)
  const C = await dash(9503)
  eq('C (stranger): the private trips are absent; the public one is shown but is not theirs', [find(C.rows, X1), find(C.rows, X3), find(C.rows, X4)].map(x => x === undefined), [true, true, true])
  { const e = find(C.rows, X2); eq('C on the public trip: not a member, no role, attention 0, still counted', [e.is_member, e.my_role, e.attention, e.participant_count], [false, null, 0, 1]) }
  const D = await dash(9504)
  eq('D sees their own private trip X3 and X1 (where they are on the trip), and is a member of both', D.rows.filter(r => r.is_member).map(r => r.trip.id).sort(), [X1, X3].sort())
  await owner(`update trip_participants set active=false where trip_id=$1 and user_id=$2`, [X1, UB])
  { const e = find((await dash(9502)).rows, X1)
    ok('a removed person: not a member, no role, attention 0 on that trip (the trip row may still be visible, as before)', !e || (e.is_member === false && e.my_role === null && e.attention === 0), e && { m: e.is_member, r: e.my_role, a: e.attention })
    ok('...and the head count no longer includes them', !e || e.participant_count === 2, e?.participant_count) }
  await owner(`update trip_participants set active=true where trip_id=$1 and user_id=$2`, [X1, UB])
  { const Adm = await dash(10)
    ok('the site admin sees every trip', [X1, X2, X3, X4].every(id => find(Adm.rows, id)), Adm.e?.message)
    eq('...and is a member of none of them', Adm.rows.filter(r => [X1, X2, X3, X4].includes(r.trip.id)).map(r => r.is_member), [false, false, false, false]) }
  { const s = await call('svc', `select jsonb_array_length(my_dashboard()) n`); ok('the service role can call it (no person, so attention 0 everywhere)', !s.e && s.r.n >= 4, s.e?.message) }
  await fails('anon cannot call my_dashboard', 'anon', `select my_dashboard() j`, [], { code: '42501' })
  { const none = await call(null, `select my_dashboard() j`); ok('no signed-in person: an empty list or nothing, never an error and never someone else\'s data', !none.e && none.r.j.every(x => x.is_member === false && x.attention === 0), none.e?.message) }

  // ---- idempotence, shape, grants
  const sig = async () => JSON.stringify(await qad(`select p.proname n, md5(p.prosrc) m, p.prosecdef d, p.provolatile v, coalesce(p.proconfig::text,'') c from pg_proc p where p.pronamespace='public'::regnamespace and p.proname = 'my_dashboard'`))
  const s1 = await sig()
  await owner(fs.readFileSync(MIGD, 'utf8'))
  eq('re-applying changes nothing', await sig(), s1)
  eq('function: SECURITY INVOKER, STABLE, pinned search_path', await qad(`select p.prosecdef d, p.provolatile v, p.proconfig::text c from pg_proc p where p.pronamespace='public'::regnamespace and p.proname='my_dashboard'`),
    [{ d: false, v: 's', c: '{"search_path=public, pg_temp"}' }])
  eq('grants: authenticated and service_role may call it; anon and PUBLIC may not',
    await qad(`select has_function_privilege('anon', p.oid,'EXECUTE') a, has_function_privilege('authenticated', p.oid,'EXECUTE') u, has_function_privilege('service_role', p.oid,'EXECUTE') s,
      (select count(*)::int from aclexplode(p.proacl) x where x.grantee = 0) pub from pg_proc p where p.pronamespace='public'::regnamespace and p.proname='my_dashboard'`),
    [{ a: false, u: true, s: true, pub: 0 }])
}
