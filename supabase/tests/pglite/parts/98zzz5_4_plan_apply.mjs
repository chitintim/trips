// ======================================================================================================================================
// PLAN APPLY (20261222120000): ai_proposals.applied_keys + claim / release / record RPCs, one plan event per decided option (unique index), bookings.end_date.
// Runs after 98zz_api_surface (which creates the ai_proposals / bookings stubs and the live policies) and after the other wave-1 parts, before the combined-grants check.
// The migration is additive, so it leaves the shared database valid for the parts after it. The rollback-only rehearsal is dry-run at the end of this part.
// ======================================================================================================================================
{
  const MIGP = M + '20261222120000_plan_apply.sql'
  const PRE = fs.readFileSync(path.join(ROOT, 'supabase/rehearsal/20261222120000_plan_apply_preflight.sql'), 'utf8')
  const q1p = async (sql, params) => { await jwt(null); return (await db.query(sql, params)).rows[0] }
  const qap = async (sql, params) => { await jwt(null); return (await db.query(sql, params)).rows }
  const TP = '10000000-0000-0000-0000-000000950001'
  const TQ = '10000000-0000-0000-0000-000000950002'
  const ORG = 1, CREATOR = 2, MEMBER = 3, OUTSIDER = 9, ADMIN = 10
  await db.query(`insert into trips(id, name, created_by, start_date, end_date, location) values ($1,'Plan apply',$2,'2027-01-11','2027-01-13', 'nowhere'), ($3,'Other trip',$2,'2027-02-01','2027-02-03', 'nowhere') on conflict do nothing`, [TP, U(CREATOR), TQ])
  await db.query(`insert into trip_participants(trip_id,user_id,role,active) values ($1,$2,'organizer',true), ($1,$3,'participant',true), ($1,$4,'participant',true), ($5,$6,'organizer',true) on conflict do nothing`, [TP, U(ORG), U(CREATOR), U(MEMBER), TQ, U(CREATOR)])
  const newProposal = async (by = CREATOR, trip = TP) => (await q1p(`insert into ai_proposals(trip_id, created_by, actions) values ($1,$2,'[]'::jsonb) returning id`, [trip, U(by)])).id
  const keysOf = async id => (await q1p(`select applied_keys k from ai_proposals where id=$1`, [id])).k
  const OPT1 = '95000000-0000-0000-0000-000000000001', OPT2 = '95000000-0000-0000-0000-000000000002'

  // ---- pre-flight worksheet: groups A and B run before the apply and say "nothing here yet, no duplicates"
  {
    const cut = PRE.indexOf('-- C. Information')
    ok('preflight file has groups A-C', cut > 0)
    const results = await db.exec(PRE.slice(0, cut))
    const sel = (Array.isArray(results) ? results : [results]).filter(r => r?.rows)
    eq('preflight A (pre-apply): no columns, no functions, no index', [sel[0].rows[0].a_columns, sel[0].rows[0].a_functions, sel[0].rows[0].a_index].map(Number), [0, 0, 0])
    eq('preflight B (pre-apply): no decided option has two events', sel[1].rows.length, 0)
    const info = await db.exec(PRE.slice(cut))
    ok('preflight C runs', (Array.isArray(info) ? info : [info]).some(r => r?.rows?.[0] && 'c_proposals' in r.rows[0]))
  }

  // ---- the apply refuses a wrong state, loudly, and leaves nothing behind
  const bad = async (label, setup, want, undo) => {
    await db.exec(setup)
    let msg = null
    try { await db.exec(fs.readFileSync(MIGP, 'utf8')) } catch (e) { msg = e.message }
    await db.exec(undo)
    ok(label, !!msg && msg.includes(want), msg)
  }
  await bad('pre-flight: ai_proposals missing -> clear failure', 'ALTER TABLE ai_proposals RENAME TO ai_proposals_x', 'are missing', 'ALTER TABLE ai_proposals_x RENAME TO ai_proposals')
  await bad('pre-flight: an applied_keys column of another type -> clear failure', 'ALTER TABLE ai_proposals ADD COLUMN applied_keys text', 'another type', 'ALTER TABLE ai_proposals DROP COLUMN applied_keys')
  await bad('pre-flight: an end_date column of another type -> clear failure', 'ALTER TABLE bookings ADD COLUMN end_date text', 'another type', 'ALTER TABLE bookings DROP COLUMN end_date')
  await bad('pre-flight: claim_proposal_action taken with another signature -> clear failure', 'CREATE FUNCTION claim_proposal_action(a int) RETURNS int LANGUAGE sql AS $$ select 1 $$', 'different signature', 'DROP FUNCTION claim_proposal_action(int)')
  await bad('pre-flight: an index of that name with another definition -> clear failure', 'CREATE INDEX trip_timeline_events_source_option_uidx ON trip_timeline_events (title)', 'another definition', 'DROP INDEX trip_timeline_events_source_option_uidx')
  {
    const ev = '95000000-0000-0000-0000-0000000000e0'
    await db.query(`insert into trip_timeline_events(id, trip_id, event_date, title, source_option_id, created_by) values ($1,$2,'2027-01-12','Dinner',$3,$5), ($4,$2,'2027-01-12','Dinner again',$3,$5)`, [ev, TP, OPT1, '95000000-0000-0000-0000-0000000000e1', U(ORG)])
    const pre = (await db.exec(PRE.slice(0, PRE.indexOf('-- C. Information')))).filter(r => r?.rows)
    eq('preflight B lists the option with two events', [pre[1].rows.length, Number(pre[1].rows[0]?.events)], [1, 2])
    await bad('pre-flight: a decided option with two events -> refused, nothing deleted', 'select 1', 'more than one plan event', 'select 1')
    eq('...and both events are still there', (await q1p(`select count(*)::int n from trip_timeline_events where source_option_id=$1`, [OPT1])).n, 2)
    await db.query(`delete from trip_timeline_events where trip_id=$1`, [TP])
  }
  eq('nothing was created by the failed pre-flights', [(await qap(`select 1 from information_schema.columns where table_schema='public' and ((table_name='ai_proposals' and column_name='applied_keys') or (table_name='bookings' and column_name='end_date'))`)).length,
    (await qap(`select 1 from pg_proc where pronamespace='public'::regnamespace and proname in ('release_proposal_action','record_proposal_created','_assert_proposal_editor')`)).length], [0, 0])

  // ---- old clients: select * and an insert that does not name the new columns work before and after
  const PBEFORE = await newProposal()
  const colsOf = async t => (await qap(`select column_name from information_schema.columns where table_schema='public' and table_name=$1 order by ordinal_position`, [t])).map(r => r.column_name)
  const [aBefore, bBefore] = [await colsOf('ai_proposals'), await colsOf('bookings')]
  await db.exec(fs.readFileSync(MIGP, 'utf8'))
  eq('ai_proposals gains exactly applied_keys, at the end', await colsOf('ai_proposals'), [...aBefore, 'applied_keys'])
  eq('bookings gains exactly end_date, at the end', await colsOf('bookings'), [...bBefore, 'end_date'])
  eq('applied_keys: jsonb, not null, default []', await qap(`select data_type d, is_nullable n, column_default c from information_schema.columns where table_schema='public' and table_name='ai_proposals' and column_name='applied_keys'`), [{ d: 'jsonb', n: 'NO', c: "'[]'::jsonb" }])
  eq('bookings.end_date: date, nullable, no default', await qap(`select data_type d, is_nullable n, column_default c from information_schema.columns where table_schema='public' and table_name='bookings' and column_name='end_date'`), [{ d: 'date', n: 'YES', c: null }])
  eq('an existing proposal reads as no applied actions', await keysOf(PBEFORE), [])
  {
    const r1 = await call(CREATOR, `select * from ai_proposals where id=$1`, [PBEFORE])
    ok('old client: select * from ai_proposals works and carries applied_keys: []', !r1.e && Array.isArray(r1.r?.applied_keys), r1.e?.message)
    const r2 = await call(CREATOR, `update ai_proposals set status='approved' where id=$1 returning status`, [PBEFORE])
    ok('old client: the status update that does not name applied_keys still works', !r2.e && r2.r?.status === 'approved', r2.e?.message)
  }

  // ---- idempotence
  const sig = async () => JSON.stringify(await qap(`select proname n, md5(prosrc) m, prosecdef d, proconfig::text c from pg_proc where pronamespace='public'::regnamespace and proname in ('claim_proposal_action','release_proposal_action','record_proposal_created','_assert_proposal_editor') order by 1`))
  const s1 = await sig()
  await db.exec(fs.readFileSync(MIGP, 'utf8'))
  eq('re-applying changes no function', await sig(), s1)
  eq('re-applying leaves exactly one index of that name', (await qap(`select 1 from pg_indexes where schemaname='public' and indexname='trip_timeline_events_source_option_uidx'`)).length, 1)

  // ---- claim: atomic, once
  {
    const P = await newProposal()
    const c1 = await call(CREATOR, `select claim_proposal_action($1, 'act-1') j`, [P])
    eq('the creator claims an action: true', c1.r?.j, true)
    const c2 = await call(CREATOR, `select claim_proposal_action($1, 'act-1') j`, [P])
    eq('claiming it again: false (already claimed)', c2.r?.j, false)
    const c3 = await call(ORG, `select claim_proposal_action($1, 'act-1') j`, [P])
    eq('a second organiser (another device) claiming the same action: false', c3.r?.j, false)
    const c4 = await call(ORG, `select claim_proposal_action($1, 'act-2') j`, [P])
    eq('an organiser claims a different action: true', c4.r?.j, true)
    const k = await keysOf(P)
    eq('applied_keys now holds both, in order, with a time', [k.map(x => x.key), k.every(x => typeof x.at === 'string')], [['act-1', 'act-2'], true])
    await fails('a member who did not create it cannot claim', MEMBER, `select claim_proposal_action($1, 'x') j`, [P], { code: '42501', hint: 'not_allowed' })
    await fails('a person outside the trip cannot claim', OUTSIDER, `select claim_proposal_action($1, 'x') j`, [P], { code: '42501', hint: 'not_allowed' })
    const adm = await call(ADMIN, `select claim_proposal_action($1, 'act-3') j`, [P])
    eq('a site admin can claim', adm.r?.j, true)
    await fails('anon cannot claim', 'anon', `select claim_proposal_action($1, 'x') j`, [P], { code: '42501' })
    await fails('no JWT at all is refused', null, `select claim_proposal_action($1, 'x') j`, [P], { code: '42501' })
    await fails('an unknown proposal: P0002 proposal_not_found', ORG, `select claim_proposal_action($1, 'x') j`, ['95000000-0000-0000-0000-00000000dead'], { code: 'P0002', hint: 'proposal_not_found' })
    await fails('an empty key is refused', CREATOR, `select claim_proposal_action($1, '  ') j`, [P], { code: '22023', hint: 'bad_key' })
    await fails('a 129-character key is refused', CREATOR, `select claim_proposal_action($1, $2) j`, [P, 'k'.repeat(129)], { code: '22023', hint: 'bad_key' })
    const ok128 = await call(CREATOR, `select claim_proposal_action($1, $2) j`, [P, 'k'.repeat(128)])
    eq('a 128-character key is fine', ok128.r?.j, true)
    // an organiser of ANOTHER trip is not allowed on this one
    await fails('an organiser of a different trip cannot claim', 2, `select claim_proposal_action($1, 'x') j`, [await newProposal(ORG, TP)], { hint: 'not_allowed' })
  }

  // ---- release and record
  {
    const P = await newProposal()
    await call(CREATOR, `select claim_proposal_action($1, 'sec') j`, [P])
    const rec = await call(CREATOR, `select record_proposal_created($1, 'sec', $2::uuid) j`, ['' + P, '95000000-0000-0000-0000-0000000000aa'])
    eq('record: stores the created id on the claimed action', [rec.r?.j, (await keysOf(P))[0].created_id], [true, '95000000-0000-0000-0000-0000000000aa'])
    const rel1 = await call(CREATOR, `select release_proposal_action($1, 'sec') j`, [P])
    eq('release: a finished write (it has a created id) is NOT given back', [rel1.r?.j, (await keysOf(P)).length], [false, 1])
    await call(CREATOR, `select claim_proposal_action($1, 'upd') j`, [P])
    const rel2 = await call(CREATOR, `select release_proposal_action($1, 'upd') j`, [P])
    eq('release: a claim whose write failed is given back', [rel2.r?.j, (await keysOf(P)).map(x => x.key)], [true, ['sec']])
    const again = await call(ORG, `select claim_proposal_action($1, 'upd') j`, [P])
    eq('...and can be claimed again (by anyone allowed)', again.r?.j, true)
    const rel3 = await call(CREATOR, `select release_proposal_action($1, 'never-claimed') j`, [P])
    eq('release: a key that was never claimed does nothing', rel3.r?.j, false)
    const rec2 = await call(CREATOR, `select record_proposal_created($1, 'never-claimed', $2::uuid) j`, [P, '95000000-0000-0000-0000-0000000000ab'])
    eq('record: a key that was never claimed does nothing', rec2.r?.j, false)
    await fails('record: no id is refused', CREATOR, `select record_proposal_created($1, 'sec', null) j`, [P], { code: '22023', hint: 'bad_id' })
    await fails('a member cannot release', MEMBER, `select release_proposal_action($1, 'sec') j`, [P], { code: '42501' })
    await fails('a member cannot record', MEMBER, `select record_proposal_created($1, 'sec', $2::uuid) j`, [P, '95000000-0000-0000-0000-0000000000ab'], { code: '42501' })
    // a legacy / hand-written plain string key still counts as claimed
    await db.query(`update ai_proposals set applied_keys='["old-key"]'::jsonb where id=$1`, [P])
    eq('a plain-string key (written by hand) counts as claimed', (await call(CREATOR, `select claim_proposal_action($1, 'old-key') j`, [P])).r?.j, false)
  }

  // ---- as large as the functions make them: 60 actions, keys of 128 characters (the contract's limits), all claimed and kept
  {
    const P = await newProposal()
    const keys = Array.from({ length: 60 }, (_, i) => String(i).padStart(128, 'k'))
    let claimed = 0
    for (const k of keys) if ((await call(CREATOR, `select claim_proposal_action($1, $2) j`, [P, k])).r?.j === true) claimed++
    eq('60 actions with 128-character keys are all claimed and stored', [claimed, (await keysOf(P)).length], [60, 60])
    await fails('a 129-character key is refused', CREATOR, `select claim_proposal_action($1, $2) j`, [P, 'k'.repeat(129)], { code: '22023', hint: 'bad_key' })
  }

  // ---- the unique index: one plan event per decided option
  {
    const ins = (n, opt) => call(null, `insert into trip_timeline_events(trip_id, event_date, title, source_option_id, created_by) values ($1,'2027-01-12',$2,$3,$4) returning id`, [TP, 'E' + n, opt, U(ORG)])
    const first = await ins(1, OPT2)
    ok('the first event for an option is saved', !first.e, first.e?.message)
    const dup = await ins(2, OPT2)
    ok('a second event for the same option is refused (23505)', dup.e?.code === '23505', dup.e?.message)
    ok('events with no source option are not limited', !(await ins(3, null)).e && !(await ins(4, null)).e)
    ok('a different option is fine', !(await ins(5, OPT1)).e)
    const upd = await call(null, `update trip_timeline_events set title='Renamed' where source_option_id=$1 returning title`, [OPT2])
    ok('editing the event is fine', !upd.e && upd.r?.title === 'Renamed')
    // M3: another trip can neither point at this trip's option nor block it (TQ is another trip)
    const SEC = '95000000-0000-0000-0000-0000000005ec', OPT3 = '95000000-0000-0000-0000-000000000003'
    await db.query(`insert into planning_sections(id, trip_id, title, section_type) values ($1,$2,'M3 question','accommodation') on conflict do nothing`, [SEC, TP])
    await db.query(`insert into options(id, section_id, title) values ($1,$2,'M3 option') on conflict do nothing`, [OPT3, SEC])
    const cross = await call(null, `insert into trip_timeline_events(trip_id, event_date, title, source_option_id, created_by) values ($1,'2027-01-12','Squat',$2,$3) returning id`, [TQ, OPT3, U(ORG)])
    eq('an event on another trip cannot point at this option', [cross.e?.code, cross.e?.hint], ['23514', 'wrong_trip'])
    ok('... so the option\'s own trip is never blocked', !(await ins(6, OPT3)).e)
    const moved = await call(null, `update trip_timeline_events set trip_id=$1 where source_option_id=$2 returning id`, [TQ, OPT3])
    eq('... and an event cannot be moved to another trip with its option', moved.e?.hint, 'wrong_trip')
    eq('the index is per trip', /\(trip_id, source_option_id\)/.test((await q1p(`select indexdef d from pg_indexes where indexname='trip_timeline_events_source_option_uidx'`)).d), true)
    await db.query(`delete from trip_timeline_events where trip_id=$1`, [TP])
  }

  // ---- bookings.end_date round trip
  {
    const b = await q1p(`insert into bookings(trip_id, title, booked_by, booking_date, end_date) values ($1,'Hotel',$2,'2027-01-11','2027-01-13') returning booking_date::text s, end_date::text e`, [TP, U(ORG)])
    eq('a booking keeps its check-out date', [b.s, b.e], ['2027-01-11', '2027-01-13'])
    const b2 = await q1p(`insert into bookings(trip_id, title, booked_by, booking_date) values ($1,'Flight',$2,'2027-01-11') returning end_date e`, [TP, U(ORG)])
    eq('an old-style insert leaves end_date empty', b2.e, null)
    await db.query(`delete from bookings where trip_id=$1`, [TP])
  }

  // ---- save_booking with end_date
  {
    const bk = '95000000-0000-0000-0000-0000000000b1', bad = '95000000-0000-0000-0000-0000000000b2'
    const save = (booking, id, stamp = null) => call(ORG, `select save_booking($1::jsonb, null, null, $2::uuid, $3::timestamptz) j`, [JSON.stringify(booking), id, stamp])
    const endOf = async () => (await q1p(`select end_date::text e from bookings where id=$1`, [bk])).e
    const made = await save({ trip_id: TP, title: 'Hotel', booking_date: '2027-01-11', end_date: '2027-01-13' }, bk)
    eq('save_booking: end_date is saved on create', [made.e?.message, await endOf()], [undefined, '2027-01-13'])
    const kept = await save({ title: 'Hotel, renamed' }, bk, made.r?.j.updated_at)
    eq('save_booking: an edit that does not mention end_date keeps it', [kept.e?.message, await endOf()], [undefined, '2027-01-13'])
    const cleared = await save({ end_date: null }, bk, kept.r?.j.updated_at)
    eq('save_booking: end_date null clears it', [cleared.e?.message, await endOf()], [undefined, null])
    await fails('save_booking: an end_date before booking_date is refused', ORG, `select save_booking($1::jsonb, null, null, $2::uuid) j`,
      [JSON.stringify({ trip_id: TP, title: 'Hotel', booking_date: '2027-01-12', end_date: '2027-01-11' }), bad], { code: '22023', hint: 'bad_booking' })
    await db.query(`delete from bookings where trip_id=$1`, [TP])
    // L6 for the replaced save_booking
    await jwt(null); await db.query(`insert into trips(id,name,created_by, location) values ($1,'Third trip',$2, 'nowhere') on conflict do nothing`, ['95000000-0000-0000-0000-00000000a0a1', U(1)])
    await db.query(`insert into trip_timeline_events(id, trip_id, event_date, title, created_by) values ($1,$2,'2027-01-10','Theirs',$3)`, ['95000000-0000-0000-0000-0000000000f9', '95000000-0000-0000-0000-00000000a0a1', U(ORG)])
    const foreign = await call(ORG, `select save_booking($1::jsonb, $2::jsonb, null, $3::uuid) j`, [JSON.stringify({ trip_id: TP, title: 'Ours' }), JSON.stringify({ id: '95000000-0000-0000-0000-0000000000f9', title: 'Ours', event_date: '2027-01-10' }), bk])
    eq('save_booking: a plan entry id of another trip is refused', foreign.e?.hint, 'exists')
    await jwt(null); await db.query(`delete from trip_timeline_events where id=$1`, ['95000000-0000-0000-0000-0000000000f9'])
  }

  // ---- L3: running 090000 again now would undo this migration's save_booking: it refuses and changes nothing
  {
    const body = async () => (await q1p(`select md5(prosrc) m from pg_proc where proname='save_booking'`)).m
    const was = await body()
    let msg = null
    try { await jwt(null); await db.exec(fs.readFileSync(M + '20261222090000_atomic_creates.sql', 'utf8')) } catch (e) { msg = e.message }
    ok('re-running 090000 after plan_apply is refused', !!msg && /would undo it/.test(msg), msg)
    eq('... and save_booking is untouched', await body(), was)
  }

  // ---- shape and grants
  eq('functions: the three RPCs are security definer, volatile, pinned search_path',
    await qap(`select proname n, prosecdef d, provolatile v, proconfig::text c from pg_proc where pronamespace='public'::regnamespace and proname in ('claim_proposal_action','release_proposal_action','record_proposal_created') order by 1`),
    ['claim_proposal_action', 'record_proposal_created', 'release_proposal_action'].map(n => ({ n, d: true, v: 'v', c: '{"search_path=public, pg_temp"}' })))
  eq('grants: anon and PUBLIC have none; signed-in people and the service role may call the three RPCs; the helper is for the service role only',
    await qap(`select p.proname n, has_function_privilege('anon', p.oid,'EXECUTE') a, has_function_privilege('authenticated', p.oid,'EXECUTE') u, has_function_privilege('service_role', p.oid,'EXECUTE') s,
      (select count(*)::int from aclexplode(p.proacl) x where x.grantee = 0) pub from pg_proc p where p.pronamespace='public'::regnamespace and p.proname in ('claim_proposal_action','release_proposal_action','record_proposal_created','_assert_proposal_editor') order by 1`),
    [{ n: '_assert_proposal_editor', a: false, u: false, s: true, pub: 0 }, { n: 'claim_proposal_action', a: false, u: true, s: true, pub: 0 }, { n: 'record_proposal_created', a: false, u: true, s: true, pub: 0 }, { n: 'release_proposal_action', a: false, u: true, s: true, pub: 0 }])
  await fails('a signed-in person cannot call the internal helper', CREATOR, `select _assert_proposal_editor($1) j`, [await newProposal()], { code: '42501' })

  // ---- the rollback-only rehearsal: dry-run on this database (live shape + the test trip), it must PASS and leave nothing behind
  {
    const TT = 'be551bc4-a524-4b6a-a0c9-b74a7168ced4'
    await db.query(`insert into trips(id,name,created_by,base_currency,start_date,end_date, location) values ($1,'TEST payment email - delete me',$2,'GBP','2026-11-01','2026-11-03', 'nowhere') on conflict do nothing`, [TT, U(1)])
    await db.query(`insert into trip_participants(trip_id,user_id,role,active) values ($1,$2,'organizer',true),($1,$3,'participant',true) on conflict do nothing`, [TT, U(10), U(2)])
    // back to the pre-migration state for the dry run (the rehearsal applies the migration itself)
    await db.exec(`DROP FUNCTION claim_proposal_action(uuid, text); DROP FUNCTION release_proposal_action(uuid, text); DROP FUNCTION record_proposal_created(uuid, text, uuid); DROP FUNCTION _assert_proposal_editor(uuid);
      DROP INDEX trip_timeline_events_source_option_uidx; DROP TRIGGER guard_timeline_source_option ON trip_timeline_events; DROP FUNCTION guard_timeline_source_option(); ALTER TABLE ai_proposals DROP COLUMN applied_keys; ALTER TABLE bookings DROP COLUMN end_date`)
    const snap = async () => JSON.stringify([
      (await qap(`select (select count(*) from ai_proposals) p, (select count(*) from trip_timeline_events) e, (select count(*) from bookings) b, (select count(*) from activity_feed) a, (select count(*) from notifications) n, (select count(*) from trip_participants) tp, (select count(*) from users) u`))[0],
      (await qap(`select count(*)::int n, md5(string_agg(proname||pg_get_function_identity_arguments(oid)||md5(prosrc), ',' order by proname, oid::text)) m from pg_proc where pronamespace='public'::regnamespace`))[0],
      (await qap(`select string_agg(table_name||'.'||column_name, ',' order by table_name, column_name) c from information_schema.columns where table_schema='public'`))[0],
      (await qap(`select string_agg(indexname, ',' order by indexname) i from pg_indexes where schemaname='public'`))[0],
      (await qap(`select count(*)::int n from pg_policies`))[0],
    ])
    const before = await snap()
    const script = fs.readFileSync(path.join(ROOT, 'supabase/rehearsal/20261222120000_plan_apply_rehearsal.sql'), 'utf8')
    let msg = null
    await jwt(null)
    try { await db.exec(script) } catch (e) { msg = e.message }
    try { await db.exec('ROLLBACK') } catch { /* already rolled back */ }
    if (!msg?.startsWith('REHEARSAL PASS')) console.log(msg)
    ok('rehearsal: ends in a REHEARSAL error', !!msg && msg.startsWith('REHEARSAL'))
    ok('rehearsal: reports PASS', !!msg && msg.startsWith('REHEARSAL PASS'))
    ok('rehearsal: message under ~6,200 chars', !!msg && msg.length < 6300, msg?.length)
    ok('rehearsal: nothing left behind', before === await snap())
    // put the migration back for the parts that run after this one
    await db.exec(fs.readFileSync(MIGP, 'utf8'))
  }
}
