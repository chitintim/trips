// ======================================================================================================================================
// ATOMIC CREATES (20261222090000): redeem_invitation, create_trip_v2, save_booking, save_question, put_on_plan.
// Runs after the wave-1 parts and BEFORE 98zzz6_combined_grants (sorted order), because the web app now calls these functions and that part checks every RPC the app calls exists.
// Stubs (created here, only what the shared stubs lack): trips / trip_participants / planning_sections / options columns and the enums the live tables have.
// ======================================================================================================================================
{
  const MIGA = M + '20261222090000_atomic_creates.sql'
  const id = n => `95000000-0000-0000-0000-${String(n).padStart(12, '0')}`
  const TA = id(9001), TB = id(9002), TC = id(9003)           // TA: GBP trip, U(1) organiser, U(2) participant; TB: second trip U(3) organiser; TC: frozen trip (U(1) organiser)
  const hint = x => x.e?.hint
  const cnt = async (t, where = 'true', params = []) => (await q1(`select count(*)::int n from ${t} where ${where}`, params)).n

  // ---- stubs ------------------------------------------------------------------------------------------------------------
  await db.exec(`
    DO $s$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'trip_status') THEN CREATE TYPE trip_status AS ENUM ('gathering_interest','confirming_participants','booking_details','booked_awaiting_departure','trip_ongoing','trip_completed'); END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'section_status') THEN CREATE TYPE section_status AS ENUM ('not_started','in_progress','completed'); END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'price_type') THEN CREATE TYPE price_type AS ENUM ('per_person_fixed','total_fixed'); END IF;
    END $s$;
    ALTER TABLE trips ADD COLUMN IF NOT EXISTS status trip_status NOT NULL DEFAULT 'gathering_interest', ADD COLUMN IF NOT EXISTS chase_settings jsonb;
    ALTER TABLE trips ALTER COLUMN name SET NOT NULL, ALTER COLUMN created_by SET NOT NULL;
    ALTER TABLE trip_participants ADD COLUMN IF NOT EXISTS confirmation_note text, ADD COLUMN IF NOT EXISTS conditional_type text DEFAULT 'none', ADD COLUMN IF NOT EXISTS conditional_date date, ADD COLUMN IF NOT EXISTS conditional_user_ids uuid[];
    ALTER TABLE planning_sections ADD COLUMN IF NOT EXISTS description text, ADD COLUMN IF NOT EXISTS status section_status NOT NULL DEFAULT 'not_started', ADD COLUMN IF NOT EXISTS order_index int NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS allow_multiple_selections boolean NOT NULL DEFAULT false, ADD COLUMN IF NOT EXISTS vote_deadline timestamptz, ADD COLUMN IF NOT EXISTS quorum int, ADD COLUMN IF NOT EXISTS voting_method text NOT NULL DEFAULT 'single',
      ADD COLUMN IF NOT EXISTS hide_votes_until_close boolean NOT NULL DEFAULT true, ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(), ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
    ALTER TABLE options ADD COLUMN IF NOT EXISTS description text, ADD COLUMN IF NOT EXISTS price numeric, ADD COLUMN IF NOT EXISTS metadata jsonb DEFAULT '{}'::jsonb, ADD COLUMN IF NOT EXISTS price_type price_type NOT NULL DEFAULT 'per_person_fixed',
      ADD COLUMN IF NOT EXISTS order_index int NOT NULL DEFAULT 0, ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(), ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
    ALTER TYPE section_type ADD VALUE IF NOT EXISTS 'activities';
  `)
  // bookings: the live constraints, and its links to the expense and the plan entry (ON DELETE SET NULL, as live)
  await db.exec(`
    ALTER TABLE bookings ADD CONSTRAINT bookings_status_check CHECK (status IN ('reserved','paid','cancelled')), ADD CONSTRAINT bookings_title_length CHECK (char_length(title) <= 200);
    ALTER TABLE bookings ADD CONSTRAINT bookings_expense_id_fkey FOREIGN KEY (expense_id) REFERENCES expenses(id) ON DELETE SET NULL, ADD CONSTRAINT bookings_timeline_event_id_fkey FOREIGN KEY (timeline_event_id) REFERENCES trip_timeline_events(id) ON DELETE SET NULL,
      ADD CONSTRAINT bookings_booked_by_fkey FOREIGN KEY (booked_by) REFERENCES users(id);
    ALTER TABLE expenses ADD CONSTRAINT expenses_booking_id_fkey FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE SET NULL;
    GRANT ALL ON ALL TABLES IN SCHEMA public TO anon, authenticated, service_role;
  `)
  await db.query(`insert into trips(id,name,created_by,base_currency,start_date,end_date, location) values ($1,'Atomic A',$4,'GBP','2027-01-10','2027-01-17', 'nowhere'),($2,'Atomic B',$4,'GBP','2027-02-10','2027-02-17', 'nowhere'),($3,'Atomic frozen',$4,'GBP','2027-03-10','2027-03-17', 'nowhere')`, [TA, TB, TC, U(11)])
  for (const [t, u, role, active] of [[TA, 1, 'organizer', true], [TA, 2, 'participant', true], [TA, 4, 'participant', true], [TB, 3, 'organizer', true], [TC, 1, 'organizer', true], [TC, 2, 'participant', true]])
    await db.query(`insert into trip_participants(trip_id,user_id,role,active) values ($1,$2,$3,$4) on conflict do nothing`, [t, U(u), role, active])

  // ---- pre-flight worksheet: groups A to D run before the apply and say "nothing here yet, everything it builds on is there"
  {
    const PRE = fs.readFileSync(path.join(ROOT, 'supabase/rehearsal/20261222090000_atomic_creates_preflight.sql'), 'utf8')
    const results = await db.exec(PRE)
    const sel = (Array.isArray(results) ? results : [results]).filter(r => r?.rows)
    eq('preflight A (pre-apply): none of the six functions yet', Number(sel[0].rows[0].a_new_functions), 0)
    eq('preflight B: save_expense, is_trip_organizer, the zone check and the lockout are there; no column missing', Object.values(sel[1].rows[0]).map(Number), [1, 1, 1, 1, 0])
    eq('preflight C: the old functions are still there', Object.values(sel[2].rows[0]).map(Number).slice(0, 2), [1, 1])
    ok('preflight D: the information counts are numbers', Object.values(sel[3].rows[0]).every(v => Number.isFinite(Number(v))), sel[3].rows[0])
  }

  // ---- the rollback-only rehearsal (the file a person pastes into the SQL editor) passes on top of this state, and leaves nothing behind
  {
    const snapRows = async () => JSON.stringify([
      (await qa(`select count(*)::int n, md5(string_agg(proname||pg_get_function_identity_arguments(oid)||md5(prosrc), ',' order by proname, oid::text)) m from pg_proc where pronamespace='public'::regnamespace`)),
      (await qa(`select (select count(*) from trips) t, (select count(*) from trip_participants) tp, (select count(*) from users) u, (select count(*) from bookings) b, (select count(*) from options) o, (select count(*) from planning_sections) ps, (select count(*) from invitations) i, (select count(*) from trip_timeline_events) ev, (select count(*) from expenses) ex`)),
      (await qa(`select count(*)::int n from pg_policies`)), (await qa(`select to_regclass('pg_temp._rehearsal') is null as no_temp`)),
    ])
    const before = await snapRows()
    let msg = null
    try { await db.exec(fs.readFileSync(path.join(ROOT, 'supabase/rehearsal/20261222090000_atomic_creates_rehearsal.sql'), 'utf8')) } catch (e) { msg = e.message }
    try { await db.exec('ROLLBACK') } catch { /* already rolled back */ }
    ok('rehearsal: ends in a REHEARSAL message', !!msg && msg.startsWith('REHEARSAL'), msg?.slice(0, 300))
    ok('rehearsal: reports PASS', !!msg && msg.startsWith('REHEARSAL PASS'), msg?.slice(0, 1500))
    ok('rehearsal: message fits the SQL editor (under ~6,200 chars)', !!msg && msg.length < 6300, msg?.length)
    eq('rehearsal: nothing left behind (functions, rows, policies)', await snapRows(), before)
  }

  // ---- pre-flight fails loudly on the wrong state
  const bad = async (label, setup, want, undo) => {
    await db.exec(setup)
    let msg = null
    try { await db.exec(fs.readFileSync(MIGA, 'utf8')) } catch (e) { msg = e.message }
    await db.exec(undo)
    ok(label, !!msg && msg.includes(want), msg)
  }
  await bad('pre-flight: save_expense missing -> clear failure', 'ALTER FUNCTION save_expense(jsonb,jsonb,uuid,timestamptz) RENAME TO save_expense_x', 'save_expense is missing', 'ALTER FUNCTION save_expense_x(jsonb,jsonb,uuid,timestamptz) RENAME TO save_expense')
  await bad('pre-flight: trips.time_zone missing -> clear failure', 'ALTER TABLE trips RENAME COLUMN time_zone TO tz_x', 'trips.time_zone', 'ALTER TABLE trips RENAME COLUMN tz_x TO time_zone')
  await bad('pre-flight: bookings.expense_id missing -> clear failure', 'ALTER TABLE bookings RENAME COLUMN expense_id TO ex_x', 'bookings.expense_id', 'ALTER TABLE bookings RENAME COLUMN ex_x TO expense_id')
  await bad('pre-flight: save_booking taken with another signature -> clear failure', 'CREATE FUNCTION save_booking(x int) RETURNS int LANGUAGE sql AS $$ select 1 $$', 'another signature', 'DROP FUNCTION save_booking(int)')
  await bad('pre-flight: invitation_code_locked_out missing -> clear failure', 'ALTER FUNCTION invitation_code_locked_out(text) RENAME TO icl_x', 'invitation_code_locked_out', 'ALTER FUNCTION icl_x(text) RENAME TO invitation_code_locked_out')

  // ---- apply, and apply again: nothing changes
  const snapFn = async () => qa(`select proname, pg_get_function_identity_arguments(oid) a, md5(prosrc) m, prosecdef s, proconfig::text c, proacl::text acl from pg_proc where pronamespace='public'::regnamespace order by 1,2`)
  const snapMisc = async () => ({
    pol: await qa(`select tablename, policyname, cmd, roles::text r, qual, with_check from pg_policies where schemaname='public' order by 1,2`),
    trg: await qa(`select tgrelid::regclass::text t, tgname, tgenabled from pg_trigger where not tgisinternal order by 1,2`),
    acl: await qa(`select relname, relacl::text a, relrowsecurity r from pg_class where relnamespace='public'::regnamespace and relkind='r' order by 1`),
  })
  const fnBefore = await snapFn()
  const miscBefore = JSON.stringify(await snapMisc())
  await db.exec(fs.readFileSync(MIGA, 'utf8'))
  const a1 = [await snapFn(), JSON.stringify(await snapMisc())]
  await db.exec(fs.readFileSync(MIGA, 'utf8'))
  eq('second apply: functions identical', await snapFn(), a1[0])
  eq('second apply: policies, triggers, ACLs identical', JSON.stringify(await snapMisc()), a1[1])
  // the only table change: the three row-version triggers (they only keep updated_at moving forward, so old clients are unaffected)
  { const after = JSON.parse(a1[1]), before = JSON.parse(miscBefore)
    eq('the migration adds only the three row-version triggers', after.trg.filter(t => t.tgname === 'zz_row_version').map(t => t.t).sort(), ['bookings', 'expenses', 'planning_sections'])
    after.trg = after.trg.filter(t => t.tgname !== 'zz_row_version')
    eq('the migration touches no policy, other trigger or table ACL (old clients keep working)', after, before) }
  const newFns = a1[0].filter(f => !fnBefore.some(g => g.proname === f.proname && g.a === f.a)).map(f => f.proname).sort()
  eq('exactly the six new functions and the row-version trigger function are added', newFns, ['_bump_row_version', '_can_manage_trip', 'create_trip_v2', 'put_on_plan', 'redeem_invitation', 'save_booking', 'save_question'])
  eq('no function that already existed was replaced', fnBefore.every(f => a1[0].some(g => g.proname === f.proname && g.a === f.a && g.m === f.m)), true)
  const priv = async f => q1(`select has_function_privilege('anon',$1,'EXECUTE') a, has_function_privilege('authenticated',$1,'EXECUTE') u, has_function_privilege('public',$1,'EXECUTE') p`, ['public.' + f])
  for (const f of ['redeem_invitation(text)', 'create_trip_v2(jsonb,jsonb,uuid)', 'save_booking(jsonb,jsonb,jsonb,uuid,timestamptz,jsonb)', 'save_question(jsonb,jsonb,uuid,timestamptz)', 'put_on_plan(uuid,jsonb,uuid)'])
    eq('privileges: ' + f + ' is for signed-in people only', await priv(f), { a: false, u: true, p: false })
  eq('every new function is security definer with a pinned search_path', (await qa(`select proname from pg_proc where proname in ('redeem_invitation','create_trip_v2','save_booking','save_question','put_on_plan','_can_manage_trip') and (not prosecdef or proconfig::text <> '{"search_path=public, pg_temp"}')`)).length, 0)
  eq('anon cannot call redeem_invitation', (await call('anon', `select redeem_invitation('X') j`)).e?.code, '42501')

  // ======================================================================================================================
  // redeem_invitation
  // ======================================================================================================================
  const INV = async (n, over = {}) => {
    const i = { code: 'CODE' + n, trip: TA, used_by: null, max_uses: null, current_uses: 0, expires: "now() + interval '7 days'", ...over }
    await db.query(`insert into invitations(id,code,created_by,trip_id,used_by,max_uses,current_uses,expires_at) values ($1,$2,$3,$4,$5,$6,$7,${i.expires})`, [id(100 + n), i.code, U(10), i.trip, i.used_by, i.max_uses, i.current_uses])
    return i.code
  }
  const REDEEM = (u, code) => call(u, `select redeem_invitation($1) j`, [code])
  {
    const c = await INV(1)
    const r1 = await REDEEM(21, c)
    ok('redeem: a valid single-use code works', !r1.e && r1.r.j.trip_id === TA && r1.r.j.replayed === false, r1.e?.message)
    eq('redeem: the person is on the trip as a participant with no reply yet', await q1(`select role::text r, active a, confirmation_status::text s from trip_participants where trip_id=$1 and user_id=$2`, [TA, U(21)]), { r: 'participant', a: true, s: null })
    eq('redeem: the invitation is marked used, once', await q1(`select used_by::text u, current_uses n, status::text s from invitations where code=$1`, [c]), { u: U(21), n: 1, s: 'pending_verification' })
    const r2 = await REDEEM(21, c)
    ok('redeem: the same person again is a replay (nothing written twice)', !r2.e && r2.r.j.replayed === true && r2.r.j.trip_id === TA, r2.e?.message)
    eq('redeem: ... uses still 1 and still one place', [(await q1(`select current_uses n from invitations where code=$1`, [c])).n, await cnt('trip_participants', 'trip_id=$1 and user_id=$2', [TA, U(21)])], [1, 1])
    const r3 = await REDEEM(9, c)
    eq('redeem: a second person is refused (invite_used) and is NOT added to the trip', [hint(r3), await cnt('trip_participants', 'trip_id=$1 and user_id=$2', [TA, U(9)])], ['invite_used', 0])
    eq('redeem: ... and the invitation still belongs to the first person', (await q1(`select used_by::text u from invitations where code=$1`, [c])).u, U(21))
  }
  {
    const c = await INV(2, { expires: "now() - interval '1 day'" })
    eq('redeem: an expired code is refused (invite_expired), nobody added', [hint(await REDEEM(9, c)), await cnt('trip_participants', 'trip_id=$1 and user_id=$2', [TA, U(9)])], ['invite_expired', 0])
    const spent = await INV(3, { max_uses: 1, current_uses: 1 })
    eq('redeem: a spent code (uses = max) is refused (invite_used)', hint(await REDEEM(9, spent)), 'invite_used')
    eq('redeem: an unknown code is refused (invite_not_found)', hint(await REDEEM(9, 'NOPE-NOPE')), 'invite_not_found')
    await db.query(`insert into invitation_attempts(code_attempted,success) select 'LOCKED1', false from generate_series(1,31)`)
    await INV(10, { code: 'LOCKED1' })
    eq('redeem: a code that has been guessed at 31 times in 15 minutes is locked out, even for the right person', hint(await REDEEM(9, 'LOCKED1')), 'invite_not_found')
    eq('redeem: an empty code is refused', hint(await REDEEM(9, '   ')), 'invite_not_found')
    eq('redeem: no sign-in is refused', hint(await call('svc', `select redeem_invitation('CODE1') j`)), 'not_signed_in')
    const lower = await INV(4)
    const rl = await REDEEM(9, ' code4 ')
    ok('redeem: the code is matched ignoring case and spaces', !rl.e && rl.r.j.trip_id === TA, rl.e?.message)
    const noTrip = await INV(5, { trip: null })
    const rn = await REDEEM(4, noTrip)
    ok('redeem: a code with no trip is used and returns trip_id null', !rn.e && rn.r.j.trip_id === null, rn.e?.message)
    void lower
  }
  {
    // someone an organiser removed stays removed (an organiser adds them back); someone on the trip keeps their role and answer
    await db.query(`insert into trip_participants(trip_id,user_id,role,active,confirmation_status,confirmation_note) values ($1,$2,'participant',false,'confirmed','old note') on conflict (trip_id,user_id) do update set active=false, confirmation_status='confirmed', confirmation_note='old note'`, [TA, U(3)])
    const c = await INV(6)
    const rr = await REDEEM(3, c)
    eq('redeem: a person an organiser removed is refused plainly (removed), stays removed, and the code is NOT used up', [hint(rr), await q1(`select active a, confirmation_status::text s from trip_participants where trip_id=$1 and user_id=$2`, [TA, U(3)]), (await q1(`select current_uses n from invitations where code=$1`, [c])).n], ['removed', { a: false, s: 'confirmed' }, 0])
    await db.query(`update trip_participants set confirmation_status='confirmed' where trip_id=$1 and user_id=$2`, [TA, U(1)])
    const c2 = await INV(7)
    await REDEEM(1, c2)
    eq('redeem: someone already on the trip keeps their role and their answer', await q1(`select role::text r, confirmation_status::text s from trip_participants where trip_id=$1 and user_id=$2`, [TA, U(1)]), { r: 'organizer', s: 'confirmed' })
  }
  {
    // OLD clients: the two old calls still work for the caller's own id
    const c = await INV(8)
    const inv = (await q1(`select id::text i from invitations where code=$1`, [c])).i
    const m = await call(4, `select mark_invitation_used($1,$2) b`, [inv, U(4)])
    const a = await call(4, `select assign_user_to_trip($1,$2) b`, [inv, U(4)])
    ok('old client: mark_invitation_used and assign_user_to_trip still work for the caller', !m.e && m.r.b === true && !a.e && a.r.b === true, m.e?.message ?? a.e?.message)
  }
  {
    // the burned-code bug: the redeem is all or nothing. A failing step (the participant row cannot be written) must leave the code unused.
    const c = await INV(9, { trip: TB })
    await db.exec(`CREATE FUNCTION tst_block_tp() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'blocked for test'; END $$; CREATE TRIGGER tst_block_tp BEFORE INSERT ON trip_participants FOR EACH ROW WHEN (NEW.user_id = '${U(21)}') EXECUTE FUNCTION tst_block_tp()`)
    const r = await REDEEM(21, c)
    await db.exec(`DROP TRIGGER tst_block_tp ON trip_participants; DROP FUNCTION tst_block_tp()`)
    eq('redeem: if putting the person on the trip fails, the code is NOT burned', [!!r.e, (await q1(`select used_by::text u, current_uses n from invitations where code=$1`, [c]))], [true, { u: null, n: 0 }])
    const r2 = await REDEEM(21, c)
    ok('redeem: ... and trying again works', !r2.e && r2.r.j.trip_id === TB, r2.e?.message)
  }

  // ======================================================================================================================
  // create_trip_v2
  // ======================================================================================================================
  const TRIP = (over = {}) => ({ name: 'Wizard trip', location: 'Chamonix', start_date: '2027-03-01', end_date: '2027-03-05', status: 'gathering_interest', is_public: false, time_zone: 'Europe/Paris', ...over })
  const CT = (u, trip, poll, cid) => call(u, `select create_trip_v2($1::jsonb,$2::jsonb,$3::uuid)::text t`, [JSON.stringify(trip), poll == null ? null : JSON.stringify(poll), cid])
  {
    const t1 = id(2001)
    const r = await CT(2, TRIP(), null, t1)
    ok('create_trip_v2: creates the trip and returns its id', !r.e && r.r.t === t1, r.e?.message)
    eq('create_trip_v2: the trip row carries the fields and the zone', await q1(`select name, location, time_zone tz, created_by::text c, status::text s from trips where id=$1`, [t1]), { name: 'Wizard trip', location: 'Chamonix', tz: 'Europe/Paris', c: U(2), s: 'gathering_interest' })
    eq('create_trip_v2: the caller is the only organiser', await qa(`select user_id::text u, role::text r, active a from trip_participants where trip_id=$1`, [t1]), [{ u: U(2), r: 'organizer', a: true }])
    const r2 = await CT(2, TRIP(), null, t1)
    ok('create_trip_v2: the same call again gives the same trip and makes no second one', !r2.e && r2.r.t === t1 && (await cnt('trips', 'id=$1', [t1])) === 1 && (await cnt('trip_participants', 'trip_id=$1', [t1])) === 1, r2.e?.message)
    eq('create_trip_v2: another person using that id is refused', hint(await CT(3, TRIP(), null, t1)), 'exists')
    const t2 = id(2002)
    const withPoll = { ranges: [{ start: '2027-04-01', end: '2027-04-05', title: '1 Apr - 5 Apr 2027' }, { start: '2027-05-01', end: '2027-05-05', title: '1 May - 5 May 2027' }] }
    const rp = await CT(2, TRIP({ start_date: '2027-04-01', end_date: '2027-04-05', estimated_accommodation_cost: 450, accommodation_cost_currency: 'EUR' }), withPoll, t2)
    ok('create_trip_v2: with a date question it makes the question, its options and the pending flag in the same call', !rp.e, rp.e?.message)
    const sec = await q1(`select s.id::text i, s.title, s.status::text st, (select count(*)::int from options o where o.section_id=s.id) n, (select t.chase_settings from trips t where t.id=$1) cs, (select estimated_accommodation_cost::float c from trips where id=$1) cost from planning_sections s where s.trip_id=$1`, [t2])
    eq('create_trip_v2: question "Trip dates", in progress, two options, flag points at it, cost kept', [sec.title, sec.st, sec.n, sec.cs.dates_pending, sec.cs.dates_section_id === sec.i, sec.cost], ['Trip dates', 'in_progress', 2, true, true, 450])
    eq('create_trip_v2: option carries the date range', (await q1(`select metadata->'date_range'->>'start' s, metadata->'date_range'->>'end' e from options where section_id=$1 order by order_index limit 1`, [sec.i])), { s: '2027-04-01', e: '2027-04-05' })
    // all or nothing: a bad second range leaves no trip, no question
    const t3 = id(2003)
    const rb = await CT(2, TRIP(), { ranges: [{ start: '2027-04-01', end: '2027-04-05', title: 'a' }, { start: '2027-05-09', end: '2027-05-01', title: 'b' }] }, t3)
    eq('create_trip_v2: a bad date range refuses the whole save and leaves nothing behind', [hint(rb), await cnt('trips', 'id=$1', [t3]), await cnt('planning_sections', 'trip_id=$1', [t3]), await cnt('trip_participants', 'trip_id=$1', [t3])], ['bad_date_poll', 0, 0, 0])
    eq('create_trip_v2: one date choice only is refused', hint(await CT(2, TRIP(), { ranges: [{ start: '2027-04-01', end: '2027-04-05' }] }, id(2004))), 'bad_date_poll')
    eq('create_trip_v2: end before start is refused', hint(await CT(2, TRIP({ end_date: '2027-02-01' }), null, id(2005))), 'bad_dates')
    eq('create_trip_v2: a blank name is refused', hint(await CT(2, TRIP({ name: '  ' }), null, id(2006))), 'bad_trip')
    eq('create_trip_v2: an unknown time zone is refused', hint(await CT(2, TRIP({ time_zone: 'Mars/Base' }), null, id(2007))), 'bad_time_zone')
    eq('create_trip_v2: an unknown field is refused, never dropped', hint(await CT(2, { ...TRIP(), created_by: U(9) }, null, id(2008))), 'bad_trip')
    eq('create_trip_v2: no zone is stored as null (Europe/London by default in the app)', [(await CT(2, TRIP({ time_zone: '' }), null, id(2009))).e, (await q1(`select time_zone tz from trips where id=$1`, [id(2009)])).tz], [undefined, null])
    eq('create_trip_v2: anon is refused', (await call('anon', `select create_trip_v2('{}'::jsonb,null,$1)`, [id(2010)])).e?.code, '42501')
    eq('create_trip_v2: no sign-in is refused', hint(await call('svc', `select create_trip_v2($1::jsonb,null,$2)`, [JSON.stringify(TRIP()), id(2011)])), 'not_signed_in')
    // old client: the old RPC is untouched (it is a live-only function; here only its absence of change is checked through the function list above)
  }

  // ======================================================================================================================
  // save_booking
  // ======================================================================================================================
  const BK = (over = {}) => ({ trip_id: TA, title: 'Chalet Marmottes', vendor: 'Booking.com', amount: 300, currency: 'GBP', booking_date: '2027-01-10', status: 'reserved', refundable: true, ...over })
  const EV = (n, over = {}) => ({ id: id(n), title: 'Chalet Marmottes', event_date: '2027-01-10', description: 'Booked with Booking.com', ...over })
  const EXPB = (n, over = {}) => ({ id: id(n), expense: { paid_by: U(1), amount: 300, currency: 'GBP', description: 'Chalet Marmottes', category: 'other', payment_date: '2027-01-10', participant_ids: [U(1), U(2)] },
    splits: [{ user_id: U(1), amount: 150, split_type: 'equal' }, { user_id: U(2), amount: 150, split_type: 'equal' }], ...over })
  const SB = (u, booking, event, expense, cid, stamp = null, opts = null) => call(u, `select save_booking($1::jsonb,$2::jsonb,$3::jsonb,$4::uuid,$5::timestamptz,$6::jsonb) j`,
    [JSON.stringify(booking), event == null ? null : JSON.stringify(event), expense == null ? null : JSON.stringify(expense), cid, stamp, opts == null ? null : JSON.stringify(opts)])
  const bkRow = async b => q1(`select title, status, expense_id::text e, timeline_event_id::text t, updated_at::text u, booked_by::text by from bookings where id=$1`, [b])
  {
    const b1 = id(3001)
    const r = await SB(1, BK(), EV(3101), EXPB(3201), b1)
    ok('save_booking: creates booking, plan entry and expense in one call', !r.e && r.r.j.created === true && r.r.j.expense_id === id(3201) && r.r.j.timeline_event_id === id(3101), r.e?.message)
    eq('save_booking: the booking is linked both ways', [await bkRow(b1).then(x => [x.e, x.t, x.by]), (await q1(`select booking_id::text b from expenses where id=$1`, [id(3201)])).b], [[id(3201), id(3101), U(1)], b1])
    eq('save_booking: the expense got its splits', await qa(`select user_id::text u, amount::float a from expense_splits where expense_id=$1 order by user_id`, [id(3201)]), [{ u: U(1), a: 150 }, { u: U(2), a: 150 }])
    eq('save_booking: the plan entry belongs to the trip and its creator', await q1(`select trip_id::text t, created_by::text c, title from trip_timeline_events where id=$1`, [id(3101)]), { t: TA, c: U(1), title: 'Chalet Marmottes' })
    // replay: the same call again
    const r2 = await SB(1, BK(), EV(3101), EXPB(3201), b1)
    ok('save_booking: the same call again is a replay and writes nothing', !r2.e && r2.r.j.replayed === true && r2.r.j.expense_id === id(3201), r2.e?.message)
    eq('save_booking: ... still one booking, one plan entry, one expense', [await cnt('bookings', 'id=$1', [b1]), await cnt('trip_timeline_events', 'id=$1', [id(3101)]), await cnt('expenses', 'booking_id=$1', [b1])], [1, 1, 1])
    eq('save_booking: another organiser using that id is refused', hint(await SB(3, BK({ trip_id: TB }), null, null, b1)), 'exists')
    // edit: stale and fresh
    const stamp = (await bkRow(b1)).u
    eq('save_booking: an edit with an old stamp is refused (stale)', hint(await SB(1, { title: 'x' }, null, null, b1, '2020-01-01T00:00:00Z')), 'stale')
    const e1 = await SB(1, { title: 'Chalet Marmottes (renamed)', notes: 'ground floor' }, null, null, b1, stamp)
    ok('save_booking: an edit with the right stamp works and changes only what was sent', !e1.e && (await bkRow(b1)).title === 'Chalet Marmottes (renamed)' && (await q1(`select vendor v, amount::float a from bookings where id=$1`, [b1])).v === 'Booking.com', e1.e?.message)
    eq('save_booking: the edit moved the stamp on', (await bkRow(b1)).u !== stamp, true)
    eq('save_booking: a participant who is not an organiser cannot edit', hint(await SB(2, { title: 'hack' }, null, null, b1, (await bkRow(b1)).u)), 'not_organizer')
    // cancel with follow-ups
    const stamp2 = (await bkRow(b1)).u
    const c1 = await SB(1, { status: 'cancelled' }, null, null, b1, stamp2, { remove_expense: true, remove_event: true })
    ok('save_booking: cancelling can remove the linked expense and plan entry together', !c1.e, c1.e?.message)
    eq('save_booking: ... both are gone and the booking is cancelled and unlinked', [(await bkRow(b1)).status, (await bkRow(b1)).e, (await bkRow(b1)).t, await cnt('expenses', 'id=$1', [id(3201)]), await cnt('trip_timeline_events', 'id=$1', [id(3101)])], ['cancelled', null, null, 0, 0])
  }
  {
    // all or nothing: the expense part refuses (a frozen trip) and the booking and plan entry vanish with it
    await db.query(`insert into trip_participants(trip_id,user_id,role,active) values ($1,$2,'participant',true) on conflict do nothing`, [TC, U(4)])
    await db.query(`update trips set settlement_snapshot='{"frozen":true}'::jsonb where id=$1`, [TC])
    const b = id(3002)
    const r = await SB(1, BK({ trip_id: TC }), EV(3102), EXPB(3202, { expense: { ...EXPB(3202).expense, participant_ids: [U(1), U(2)] } }), b)
    eq('save_booking: a frozen trip refuses the expense (frozen) ...', hint(r), 'frozen')
    eq('save_booking: ... and the booking and the plan entry were NOT left behind', [await cnt('bookings', 'id=$1', [b]), await cnt('trip_timeline_events', 'id=$1', [id(3102)]), await cnt('expenses', 'id=$1', [id(3202)])], [0, 0, 0])
    const r2 = await SB(1, BK({ trip_id: TC }), EV(3102), null, b)
    ok('save_booking: the same booking WITHOUT an expense is fine on a frozen trip', !r2.e && r2.r.j.created === true, r2.e?.message)
    // a split that does not add up
    const b3 = id(3003)
    const bad = await SB(1, BK(), EV(3103), EXPB(3203, { splits: [{ user_id: U(1), amount: 100, split_type: 'equal' }, { user_id: U(2), amount: 100, split_type: 'equal' }] }), b3)
    eq('save_booking: splits that do not add up refuse the whole save and nothing is left', [!!bad.e, hint(bad), await cnt('bookings', 'id=$1', [b3]), await cnt('trip_timeline_events', 'id=$1', [id(3103)])], [true, 'splits_dont_add_up', 0, 0])
    // a person outside the trip as payer
    const b4 = id(3004)
    const bad2 = await SB(1, BK(), null, EXPB(3204, { expense: { ...EXPB(3204).expense, paid_by: U(22) } }), b4)
    eq('save_booking: a payer who is not on the trip refuses the whole save', [!!bad2.e, await cnt('bookings', 'id=$1', [b4])], [true, 0])
    eq('save_booking: a participant cannot create a booking', hint(await SB(2, BK(), null, null, id(3005))), 'not_organizer')
    eq('save_booking: an outsider cannot create a booking', hint(await SB(9, BK(), null, null, id(3006))), 'not_organizer')
    eq('save_booking: an unknown booking field is refused', hint(await SB(1, BK({ booked_by: U(9) }), null, null, id(3007))), 'bad_booking')
    // L6: a plan entry id that belongs to another trip is not linked to this booking
    await jwt(null); await db.query(`insert into trip_timeline_events(id, trip_id, event_date, title, created_by) values ($1,$2,'2027-01-10','Theirs',$3)`, [id(3190), TB, U(3)])
    const foreign = await SB(1, BK(), { id: id(3190), title: 'Ours', event_date: '2027-01-10' }, null, id(3009))
    eq('save_booking: a plan entry id of another trip is refused', hint(foreign), 'exists')
    eq('... and no booking is left pointing at it', [await cnt('bookings', 'id=$1', [id(3009)]), await cnt('bookings', 'timeline_event_id=$1', [id(3190)])], [0, 0])
    await jwt(null); await db.query(`delete from trip_timeline_events where id=$1`, [id(3190)])
    eq('save_booking: an unknown expense envelope key is refused', hint(await SB(1, BK(), null, { id: id(3205), expense: {}, extra: 1 }, id(3008))), 'bad_booking')
    eq('save_booking: a bad date is refused plainly', hint(await SB(1, BK({ booking_date: 'not a date' }), null, null, id(3009))), 'bad_booking')
    eq('save_booking: a blank title is refused', hint(await SB(1, BK({ title: ' ' }), null, null, id(3010))), 'bad_booking')
    eq('save_booking: a site admin may save a booking on any trip', (await SB(10, BK({ title: 'Admin booked' }), null, null, id(3011))).e, undefined)
    eq('save_booking: anon is refused', (await call('anon', `select save_booking('{}'::jsonb,null,null,$1)`, [id(3012)])).e?.code, '42501')
    // an edit that adds the expense later (the "log it as an expense" tick), and its retry
    const b5 = id(3013)
    await SB(1, BK({ amount: 80 }), null, null, b5)
    const st = (await bkRow(b5)).u
    const ex = { id: id(3206), expense: { paid_by: U(1), amount: 80, currency: 'GBP', description: 'Late expense', category: 'other', payment_date: '2027-01-10', participant_ids: [U(1)] }, splits: [{ user_id: U(1), amount: 80, split_type: 'equal' }] }
    const a1 = await SB(1, { title: 'Chalet again' }, null, ex, b5, st)
    ok('save_booking: an edit can add the expense and link it', !a1.e && (await bkRow(b5)).e === id(3206), a1.e?.message)
    const a2 = await SB(1, { title: 'Chalet again' }, null, ex, b5, st)
    // (answers replayed = true when the stamp has moved on; when the edit lands in the same clock tick it is simply applied again; either way no clash and no second expense)
    ok('save_booking: the same edit sent twice is not a clash and makes no second expense', !a2.e && (await cnt('expenses', 'booking_id=$1', [b5])) === 1 && (await bkRow(b5)).e === id(3206), a2.e?.message)
    // the plan entry on an edit of a booking that has none
    const a3 = await SB(1, { title: 'Chalet again 2' }, EV(3104), null, b5, (await bkRow(b5)).u)
    ok('save_booking: an edit can add the plan entry', !a3.e && (await bkRow(b5)).t === id(3104), a3.e?.message)
  }

  // ======================================================================================================================
  // save_question / put_on_plan
  // ======================================================================================================================
  const SQ = (u, section, options, cid, stamp = null) => call(u, `select save_question($1::jsonb,$2::jsonb,$3::uuid,$4::timestamptz) j`, [JSON.stringify(section), options == null ? null : JSON.stringify(options), cid, stamp])
  const SEC = (over = {}) => ({ trip_id: TA, title: 'Where to eat?', section_type: 'activity', status: 'in_progress', order_index: 0, voting_method: 'single', hide_votes_until_close: false, vote_deadline: '2027-01-08T17:00:00Z', metadata: { decision_shape: 'vote' }, ...over })
  {
    const s1 = id(4001)
    const OPTS = [{ id: id(4101), title: 'Pizza', order_index: 0 }, { id: id(4102), title: 'Fondue', order_index: 1, price: 20, currency: 'GBP' }]
    const r = await SQ(1, SEC(), OPTS, s1)
    ok('save_question: creates the question and its options together', !r.e && r.r.j.created === true && r.r.j.option_ids.length === 2, r.e?.message)
    eq('save_question: the options belong to it, in order', await qa(`select id::text i, title, order_index o from options where section_id=$1 order by order_index`, [s1]), [{ i: id(4101), title: 'Pizza', o: 0 }, { i: id(4102), title: 'Fondue', o: 1 }])
    const r2 = await SQ(1, SEC(), OPTS, s1)
    ok('save_question: the same call again is a replay: one question, two options', !r2.e && r2.r.j.replayed === true && (await cnt('planning_sections', 'id=$1', [s1])) === 1 && (await cnt('options', 'section_id=$1', [s1])) === 2, r2.e?.message)
    eq('save_question: one bad option (no title) refuses everything and leaves no empty question', [hint(await SQ(1, SEC(), [{ title: 'ok' }, { title: ' ' }], id(4002))), await cnt('planning_sections', 'id=$1', [id(4002)]), await cnt('options', 'section_id=$1', [id(4002)])], ['bad_question', 0, 0])
    const stamp = (await q1(`select updated_at::text u from planning_sections where id=$1`, [s1])).u
    eq('save_question: an edit with an old stamp is refused (stale)', hint(await SQ(1, { title: 'x' }, null, s1, '2020-01-01T00:00:00Z')), 'stale')
    const e = await SQ(1, { description: 'Only the description changed' }, null, s1, stamp)
    ok('save_question: an edit that sends no deadline leaves the deadline exactly as it was', !e.e && (await q1(`select vote_deadline::text d, description from planning_sections where id=$1`, [s1])).d === (await q1(`select '2027-01-08T17:00:00Z'::timestamptz::text d`)).d, e.e?.message)
    const e2 = await SQ(1, { quorum: 3 }, [{ id: id(4101), title: 'Pizza (thin crust)' }, { id: id(4103), title: 'Raclette', order_index: 2 }], s1, (await q1(`select updated_at::text u from planning_sections where id=$1`, [s1])).u)
    ok('save_question: an edit updates a given option and adds a new one, deleting none', !e2.e && (await cnt('options', 'section_id=$1', [s1])) === 3 && (await q1(`select title t, order_index o from options where id=$1`, [id(4101)])).t === 'Pizza (thin crust)', e2.e?.message)
    const s9 = id(4009)
    await SQ(1, SEC({ title: 'Other question' }), null, s9)
    eq('save_question: an option id that belongs to another question is refused', hint(await SQ(1, { quorum: 4 }, [{ id: id(4101), title: 'steal' }], s9, (await q1(`select updated_at::text u from planning_sections where id=$1`, [s9])).u)), 'bad_question')
    eq('save_question: a participant cannot add a question', hint(await SQ(2, SEC(), null, id(4003))), 'not_organizer')
    eq('save_question: an unknown field is refused', hint(await SQ(1, SEC({ trip_id: TA, created_at: 'x' }), null, id(4004))), 'bad_question')
    eq('save_question: anon is refused', (await call('anon', `select save_question('{}'::jsonb,null,$1)`, [id(4005)])).e?.code, '42501')
  }
  {
    const s2 = id(4010)
    await SQ(1, SEC({ title: 'Ski school?' }), [{ id: id(4111), title: 'Morning class' }], s2)
    const PE = { title: 'Morning class', event_date: '2027-01-12', start_time: '09:00', category: 'activity' }
    const POP = (u, opt, ev, cid) => call(u, `select put_on_plan($1::uuid,$2::jsonb,$3::uuid) j`, [opt, JSON.stringify(ev), cid])
    const p1 = await POP(1, id(4111), PE, id(5001))
    ok('put_on_plan: puts the option on the plan', !p1.e && p1.r.j.created === true && p1.r.j.id === id(5001), p1.e?.message)
    eq('put_on_plan: the entry is linked to the option and timed', await q1(`select source_option_id::text s, start_time::text t, all_day a, trip_id::text tr from trip_timeline_events where id=$1`, [id(5001)]), { s: id(4111), t: '09:00:00', a: false, tr: TA })
    const p2 = await POP(1, id(4111), PE, id(5002))
    ok('put_on_plan: a second tap (a different entry id) gets the first entry and writes nothing', !p2.e && p2.r.j.replayed === true && p2.r.j.id === id(5001) && (await cnt('trip_timeline_events', 'source_option_id=$1', [id(4111)])) === 1, p2.e?.message)
    const p3 = await POP(1, id(4111), PE, id(5001))
    ok('put_on_plan: the very same call again is the same answer', !p3.e && p3.r.j.id === id(5001), p3.e?.message)
    eq('put_on_plan: a participant cannot change the plan', hint(await POP(2, id(4111), PE, id(5003))), 'not_organizer')
    eq('put_on_plan: an option that is gone is refused', hint(await POP(1, id(4999), PE, id(5004))), 'no_option')
    await db.query(`insert into options(id,section_id,title) values ($1,$2,'Afternoon class')`, [id(4112), s2])
    eq('put_on_plan: an entry with no day is refused', hint(await POP(1, id(4112), { title: 'x' }, id(5005))), 'bad_event')
  }

  // ---- clean up this part's rows and the stub triggers so the parts after it start as they expect
  await db.exec(`DROP FUNCTION IF EXISTS tst_block_tp() CASCADE`)

  // ---- updated_at is a version: two writes in ONE transaction (the same clock reading) still differ, so "someone else saved in between" cannot be missed
  for (const t of ['bookings', 'planning_sections', 'expenses']) {
    await jwt(null)
    await db.exec('BEGIN')
    const one = (await db.query(`update ${t} set updated_at = now() where id = (select id from ${t} limit 1) returning id, updated_at::text u`)).rows[0]
    const two = one && (await db.query(`update ${t} set updated_at = now() where id = $1 returning updated_at::text u, updated_at > $2::timestamptz later`, [one.id, one.u])).rows[0]
    await db.exec('ROLLBACK')
    ok(`row version: ${t}.updated_at moves forward on every update, even inside one transaction`, !!two && two.later === true && two.u !== one.u, [one, two])
  }
}
