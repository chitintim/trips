// ======================================================================================================================================
// PEOPLE, PLACES AND INVITATIONS (20261222140000, work package W4-A): one capacity rule in the trigger (lock, active people only, held place, queue order), waitlist order + offers,
// removal / re-adding, last organiser, roles, who can be added, and organiser invite links. Applied to the shared database AFTER the five wave-1 migrations (the API surface migration
// makes the membership helpers "active only", which this one relies on) and BEFORE the combined-grants part, so that part also checks this migration's grants.
// The capacity rule is checked against the SAME cases the TypeScript rule runs (src/features/people/lib/capacityRuleCases.json).
// ======================================================================================================================================
{
  const MIGP = M + '20261222140000_people_waitlist_invites.sql'
  const ROLLP = path.join(ROOT, 'supabase/rehearsal/20261222140000_people_rollback.sql')
  const REHP = path.join(ROOT, 'supabase/rehearsal/20261222140000_people_rehearsal.sql')
  const cases = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/features/people/lib/capacityRuleCases.json'), 'utf8')).cases
  const P = n => U(300 + n)                                   // people made here: 301.. (the trigger tests), the site admin is U(10), the creator U(11)
  const own = async (sql, params) => { await jwt(null); return (await db.query(sql, params)).rows }
  const own1 = async (sql, params) => (await own(sql, params))[0]
  const ownx = async sql => { await jwt(null); return db.exec(sql) }
  const rows = async (u, sql, params) => (await as(u, sql, params)).rows
  const TR = n => `10000000-0000-0000-0000-0000000c${String(n).padStart(4, '0')}`

  // ---- the stub shape the migration meets (live has all of these; the stub of the older parts does not)
  await ownx(`
    ALTER TABLE trips ADD COLUMN IF NOT EXISTS capacity_limit integer;
    ALTER TABLE trip_participants ADD COLUMN IF NOT EXISTS confirmation_note text, ADD COLUMN IF NOT EXISTS conditional_type text DEFAULT 'none', ADD COLUMN IF NOT EXISTS conditional_date date,
      ADD COLUMN IF NOT EXISTS conditional_user_ids uuid[], ADD COLUMN IF NOT EXISTS updated_at timestamptz DEFAULT now(), ADD COLUMN IF NOT EXISTS created_at timestamptz DEFAULT now(), ADD COLUMN IF NOT EXISTS confirmed_at timestamptz;
    ALTER TABLE trip_participants ALTER COLUMN confirmation_status SET DEFAULT 'pending';
    CREATE OR REPLACE FUNCTION update_trip_participants_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.updated_at = NOW(); RETURN NEW; END $$;
    REVOKE ALL ON FUNCTION update_trip_participants_updated_at() FROM PUBLIC, anon, authenticated;
    DROP TRIGGER IF EXISTS trigger_trip_participants_updated_at ON trip_participants;
    CREATE TRIGGER trigger_trip_participants_updated_at BEFORE UPDATE ON trip_participants FOR EACH ROW EXECUTE FUNCTION update_trip_participants_updated_at();
    ALTER TABLE invitations ADD COLUMN IF NOT EXISTS created_by uuid;
  `)
  // the two CHECK constraints live has on replies (NOT VALID: rows the older parts left behind are not re-checked; every write from here on is)
  await ownx(`
    ALTER TABLE trip_participants DROP CONSTRAINT IF EXISTS confirmed_at_only_when_confirmed, DROP CONSTRAINT IF EXISTS conditional_date_future;
    ALTER TABLE trip_participants ADD CONSTRAINT confirmed_at_only_when_confirmed CHECK ((confirmation_status = 'confirmed' AND confirmed_at IS NOT NULL) OR (confirmation_status <> 'confirmed' AND confirmed_at IS NULL)) NOT VALID;
    ALTER TABLE trip_participants ADD CONSTRAINT conditional_date_future CHECK (conditional_date IS NULL OR conditional_date >= CURRENT_DATE - interval '1 day') NOT VALID;
  `)
  for (let i = 1; i <= 30; i++) await own(`insert into users(id,role,full_name,first_name,last_name,email) values ($1,'member',$2,$3,'Test','p'||$4||'@example.invalid') on conflict (id) do nothing`, [P(i), 'Person ' + i, 'P' + i, i])
  const mkTrip = async (n, { cap = null, tracking = true, creator = 11 } = {}) => {
    await own(`insert into trips(id,name,created_by,confirmation_enabled,capacity_limit, location) values ($1,$2,$3,$4,$5, 'nowhere') on conflict (id) do nothing`, [TR(n), 'People ' + n, U(creator), tracking, cap])
    return TR(n)
  }
  const addRow = async (trip, u, role, status, extra = '') => own(`insert into trip_participants(trip_id,user_id,role,active,confirmation_status) values ($1,$2,$3,true,$4)`, [trip, u, role, status])
  const st = async (trip, u) => (await own1(`select confirmation_status s, active a, role::text r, waitlisted_at w, waitlist_offer_expires_at o, waitlist_offer_lapsed_at l, confirmed_at c, confirmation_note nt from trip_participants where trip_id=$1 and user_id=$2`, [trip, u]))

  // ---- BEFORE: pre-apply fixtures (the backfill), and the pre-flight fails loudly on the wrong state
  const BF = await mkTrip(1, { cap: 3 })
  await ownx(`ALTER TABLE trip_participants DISABLE TRIGGER trigger_enforce_capacity`)
  await own(`insert into trip_participants(trip_id,user_id,role,active,confirmation_status,created_at,updated_at) values ($1,$2,'participant',true,'waitlist','2026-01-01','2026-03-05 10:00+00'),($1,$3,'participant',true,'waitlist','2026-01-02','2026-03-01 10:00+00'),($1,$4,'participant',true,'pending','2026-01-01','2026-03-01 10:00+00')`, [BF, P(1), P(2), P(3)])
  await ownx(`ALTER TABLE trip_participants ENABLE TRIGGER trigger_enforce_capacity`)
  const bad = async (label, setup, want, undo) => {
    await ownx(setup)
    let msg = null
    try { await jwt(null); await db.exec(fs.readFileSync(MIGP, 'utf8')) } catch (e) { msg = e.message }
    await ownx(undo)
    ok(label, !!msg && msg.includes(want), msg)
  }
  await bad('pre-flight: trip_participants.active missing -> clear failure', 'ALTER TABLE trip_participants RENAME COLUMN active TO active_x', 'trip_participants.active', 'ALTER TABLE trip_participants RENAME COLUMN active_x TO active')
  await bad('pre-flight: trips.capacity_limit of another type -> clear failure', 'ALTER TABLE trips ALTER COLUMN capacity_limit TYPE bigint', 'trips.capacity_limit', 'ALTER TABLE trips ALTER COLUMN capacity_limit TYPE integer')
  await bad('pre-flight: assert_can_manage_trip missing -> clear failure', 'ALTER FUNCTION assert_can_manage_trip(uuid, uuid) RENAME TO assert_can_manage_trip_x', 'assert_can_manage_trip', 'ALTER FUNCTION assert_can_manage_trip_x(uuid, uuid) RENAME TO assert_can_manage_trip')
  await bad('pre-flight: the capacity trigger missing -> clear failure', 'ALTER TABLE trip_participants DISABLE TRIGGER trigger_enforce_capacity; DROP TRIGGER trigger_enforce_capacity ON trip_participants', 'trigger_enforce_capacity', 'CREATE TRIGGER trigger_enforce_capacity BEFORE INSERT OR UPDATE OF confirmation_status ON trip_participants FOR EACH ROW EXECUTE FUNCTION enforce_capacity_limit()')
  eq('nothing was created by the failed pre-flights', await own(`select 1 from pg_proc where pronamespace='public'::regnamespace and proname in ('_capacity_check','offer_waitlist_place','join_trip_via_link','create_trip_invitation')`), [])

  // ---- the rollback-only rehearsal passes its dry run on the pre-migration state and leaves nothing behind (skipped until the file is built)
  if (fs.existsSync(REHP)) {
    const snap = async () => JSON.stringify([
      await own(`select count(*)::int n, md5(string_agg(proname||pg_get_function_identity_arguments(oid)||md5(prosrc), ',' order by proname, oid::text)) m from pg_proc where pronamespace='public'::regnamespace`),
      await own(`select string_agg(table_name||'.'||column_name, ',' order by table_name, column_name) c from information_schema.columns where table_schema='public'`),
      await own(`select string_agg(tgname||tgrelid::regclass::text, ',' order by tgname, tgrelid::regclass::text) t from pg_trigger where not tgisinternal`),
      await own(`select (select count(*) from trip_participants) p, (select count(*) from invitations) i, (select count(*) from activity_feed) a, (select count(*) from users) u, (select count(*) from trips) t`),
    ])
    const before = await snap()
    let msg = null
    try { await jwt(null); await db.exec(fs.readFileSync(REHP, 'utf8')) } catch (e) { msg = e.message }
    try { await db.exec('ROLLBACK') } catch {}
    ok('rehearsal (dry run on the pre-migration state): ends in REHEARSAL PASS', !!msg && msg.startsWith('REHEARSAL PASS'), msg?.slice(0, 1500))
    ok('rehearsal: message fits the SQL editor pane', !!msg && msg.length < 6300, msg?.length)
    ok('rehearsal: nothing left behind', before === (await snap()))
  }

  // ---- the read-only pre-flight file runs on the pre-migration state
  { let m = null
    try { await jwt(null); await db.exec(fs.readFileSync(path.join(ROOT, 'supabase/rehearsal/20261222140000_people_preflight.sql'), 'utf8')) } catch (e) { m = e.message }
    ok('pre-flight file: every group runs on the pre-migration database', m === null, m?.slice(0, 400)) }

  // ---- apply, twice (idempotent)
  for (const k of [1, 2]) { let m = null; try { await jwt(null); await db.exec(fs.readFileSync(MIGP, 'utf8')) } catch (e) { m = e.message }; ok(`apply #${k}: the migration applies`, m === null, m?.slice(0, 500)) }

  // ---- the backfill and the new columns
  { const a = await st(BF, P(1)), b = await st(BF, P(2)), c = await st(BF, P(3))
    eq('backfill: a waitlisted person gets waitlisted_at from updated_at', [new Date(a.w).toISOString(), new Date(b.w).toISOString()], ['2026-03-05T10:00:00.000Z', '2026-03-01T10:00:00.000Z'])
    eq('backfill: someone not on the waitlist gets none', c.w, null) }

  // ======================================================================================================================================
  // 1. THE SHARED CASES: the trigger decides exactly what the TypeScript rule says
  // ======================================================================================================================================
  let n = 100
  for (const c of cases) {
    const trip = await mkTrip(++n, { cap: c.capacity, tracking: c.tracking !== false })
    await ownx(`ALTER TABLE trip_participants DISABLE TRIGGER trigger_enforce_capacity`)
    for (const p of c.people) {
      const idn = parseInt(p.id.slice(1), 10)
      const offer = p.offer === 'live' ? `now() + interval '1 hour'` : p.offer === 'expired' ? `now() - interval '1 hour'` : 'null'
      const joined = p.joined === undefined ? 'null' : `timestamptz '2027-03-01 12:00:00+00' + interval '${p.joined} minutes'`
      await own(`insert into trip_participants(trip_id,user_id,role,active,confirmation_status,waitlisted_at,waitlist_offer_expires_at,confirmed_at) values ($1,$2,'participant',$3,$4,${joined},${offer},${p.status === 'confirmed' ? 'now()' : 'null'})`, [trip, P(idn), p.active !== false, p.status])
    }
    await ownx(`ALTER TABLE trip_participants ENABLE TRIGGER trigger_enforce_capacity`)
    const actor = P(parseInt(c.actor.slice(1), 10))
    const r = await call(parseInt(c.actor.slice(1), 10) + 300, `update trip_participants set confirmation_status='confirmed' where trip_id=$1 and user_id=$2`, [trip, actor])
    ok('case "' + c.name + '": the update itself works', !r.e, r.e?.message)
    eq('case "' + c.name + '"', (await st(trip, actor)).s, c.expect)
  }

  // ======================================================================================================================================
  // 2. THE WAITLIST: order, notes, leaving, the last place
  // ======================================================================================================================================
  {
    const t = await mkTrip(200, { cap: 1 })
    await addRow(t, P(1), 'participant', 'pending'); await addRow(t, P(2), 'participant', 'pending'); await addRow(t, P(3), 'participant', 'pending')
    await as(301, `update trip_participants set confirmation_status='confirmed' where trip_id=$1 and user_id=$2`, [t, P(1)])
    eq('the first person to ask takes the last place', (await st(t, P(1))).s, 'confirmed')
    ok('... and gets a confirmed_at', (await st(t, P(1))).c !== null)
    await as(303, `update trip_participants set confirmation_status='confirmed' where trip_id=$1 and user_id=$2`, [t, P(3)])
    await as(302, `update trip_participants set confirmation_status='confirmed' where trip_id=$1 and user_id=$2`, [t, P(2)])
    const w3 = await st(t, P(3)), w2 = await st(t, P(2))
    eq('the next two go on the waitlist', [w3.s, w2.s], ['waitlist', 'waitlist'])
    ok('... each with the moment they joined it', !!w3.w && !!w2.w && new Date(w3.w) <= new Date(w2.w), [w3.w, w2.w])
    ok('... and the automatic note', w3.nt === 'Automatically moved to waitlist - trip at capacity')
    // asking again does not change the place in the queue
    await as(303, `update trip_participants set confirmation_status='confirmed' where trip_id=$1 and user_id=$2`, [t, P(3)])
    eq('asking again keeps the same place in the queue', new Date((await st(t, P(3))).w).getTime(), new Date(w3.w).getTime())
    // the first person drops out: nobody is promoted by themselves, the place is held for the front of the queue
    await as(301, `update trip_participants set confirmation_status='declined' where trip_id=$1 and user_id=$2`, [t, P(1)])
    const gone = await st(t, P(1))
    eq('someone who says no is off the waitlist machinery (no queue spot, no confirmed time)', [gone.s, gone.w, gone.c], ['declined', null, null])
    await as(302, `update trip_participants set confirmation_status='confirmed' where trip_id=$1 and user_id=$2`, [t, P(2)])
    eq('the second person in the queue cannot take the freed place ahead of the first', (await st(t, P(2))).s, 'waitlist')
    await as(303, `update trip_participants set confirmation_status='confirmed' where trip_id=$1 and user_id=$2`, [t, P(3)])
    eq('the first in the queue takes it', (await st(t, P(3))).s, 'confirmed')
    const left = await st(t, P(3))
    eq('... and leaves the queue (no queue time, no offer)', [left.w, left.o], [null, null])
    // leaving the waitlist by saying no clears the offer too
    await own(`update trip_participants set waitlist_offer_expires_at = now() + interval '1 hour', waitlist_offer_lapsed_at = now() where trip_id=$1 and user_id=$2`, [t, P(2)])
    await as(302, `update trip_participants set confirmation_status='declined' where trip_id=$1 and user_id=$2`, [t, P(2)])
    const l2 = await st(t, P(2))
    eq('saying no clears the queue spot and the offer', [l2.w, l2.o, l2.l], [null, null, null])
  }
  // old clients' status updates still work (the note, the conditional fields, the plain statuses)
  {
    const t = await mkTrip(201, { cap: 5 })
    await addRow(t, P(1), 'participant', 'pending')
    for (const s of ['interested', 'conditional', 'declined', 'pending', 'confirmed', 'cancelled']) {
      const r = await call(301, `update trip_participants set confirmation_status=$3, confirmation_note='n', updated_at=now() where trip_id=$1 and user_id=$2`, [t, P(1), s])
      ok('an old client can set its own status to ' + s, !r.e, r.e?.message)
      eq('... and it sticks: ' + s, (await st(t, P(1))).s, s)
    }
  }
  // a plain member cannot write the queue columns; organisers and the system can
  {
    const t = await mkTrip(202, { cap: 1 })
    await addRow(t, P(1), 'organizer', 'confirmed'); await addRow(t, P(2), 'participant', 'confirmed'); await addRow(t, P(3), 'participant', 'pending')
    await fails('a member cannot set their own queue time', 303, `update trip_participants set waitlisted_at = '2000-01-01' where trip_id=$1 and user_id=$2`, [t, P(3)], { hint: 'forbidden' })
    await fails('a member cannot write a lapsed marker either', 303, `update trip_participants set waitlist_offer_lapsed_at = now() where trip_id=$1 and user_id=$2`, [t, P(3)], { hint: 'forbidden' })
    await fails('a member cannot give themselves an offer', 303, `update trip_participants set waitlist_offer_expires_at = now() + interval '1 day' where trip_id=$1 and user_id=$2`, [t, P(3)], { hint: 'forbidden' })
    ok('an organiser may set the queue time', !(await call(301, `update trip_participants set waitlisted_at = '2027-01-01' where trip_id=$1 and user_id=$2`, [t, P(3)])).e)
  }

  // ======================================================================================================================================
  // 3. REMOVAL AND RE-ADDING; removed people never count
  // ======================================================================================================================================
  {
    const t = await mkTrip(210, { cap: 2 })
    await addRow(t, P(1), 'organizer', 'confirmed'); await addRow(t, P(2), 'participant', 'confirmed'); await addRow(t, P(3), 'participant', 'pending'); await addRow(t, P(4), 'participant', 'waitlist')
    await own(`update trip_participants set waitlisted_at = now(), waitlist_offer_expires_at = now() + interval '1 hour' where trip_id=$1 and user_id=$2`, [t, P(4)])
    await as(301, `update trip_participants set active=false where trip_id=$1 and user_id=$2`, [t, P(2)])
    const r = await st(t, P(2))
    eq('removing a confirmed person marks the reply cancelled', [r.a, r.s, r.c], [false, 'cancelled', null])
    await as(301, `update trip_participants set active=false where trip_id=$1 and user_id=$2`, [t, P(4)])
    const w = await st(t, P(4))
    eq('removing someone on the waitlist clears the queue spot and the offer', [w.s, w.w, w.o], ['cancelled', null, null])
    // the removed person no longer takes a place: two places, one organiser going -> a new person can confirm
    await as(303, `update trip_participants set confirmation_status='confirmed' where trip_id=$1 and user_id=$2`, [t, P(3)])
    eq('a removed person does not take a place', (await st(t, P(3))).s, 'confirmed')
    await own(`insert into trip_participants(trip_id,user_id,role,active,confirmation_status) values ($1,$2,'participant',false,'confirmed')`, [t, P(9)])   // an old row: removed while "confirmed"
    eq('get_confirmed_count counts only active people (the removed confirmed person is not in it)', (await own1(`select get_confirmed_count($1) n`, [t])).n, 2)
    // the old client's add-back: an upsert that sets only role and active
    await as(301, `insert into trip_participants(trip_id,user_id,role,active) values ($1,$2,'participant',true) on conflict (trip_id,user_id) do update set role='participant', active=true`, [t, P(2)])
    const b = await st(t, P(2))
    eq('adding someone back starts a fresh reply: no reply yet, no old place', [b.a, b.s, b.c, b.w, b.o], [true, 'pending', null, null, null])
    // a removed person who had said no stays "declined"
    await own(`update trip_participants set confirmation_status='declined' where trip_id=$1 and user_id=$2`, [t, P(2)])
    await as(301, `update trip_participants set active=false where trip_id=$1 and user_id=$2`, [t, P(2)])
    eq('a clean "declined" stays declined when the person is removed', (await st(t, P(2))).s, 'declined')
  }

  // ======================================================================================================================================
  // 4. LAST ORGANISER, ROLES, DELETE
  // ======================================================================================================================================
  {
    const t = await mkTrip(220, { cap: null })
    await addRow(t, P(1), 'organizer', 'confirmed'); await addRow(t, P(2), 'participant', 'confirmed'); await addRow(t, P(3), 'participant', 'pending')
    await fails('the only organiser cannot be demoted by themselves', 301, `update trip_participants set role='participant' where trip_id=$1 and user_id=$2`, [t, P(1)], { hint: 'last_organiser' })
    await fails('the only organiser cannot be removed', 301, `update trip_participants set active=false where trip_id=$1 and user_id=$2`, [t, P(1)], { hint: 'last_organiser' })
    await fails('... not even by the site admin', 10, `update trip_participants set role='participant' where trip_id=$1 and user_id=$2`, [t, P(1)], { hint: 'last_organiser' })
    await fails('set_participant_role refuses to demote the last organiser', 301, `select set_participant_role($1,$2,'participant') j`, [t, P(1)], { hint: 'last_organiser' })
    await fails('a member cannot change a role', 302, `select set_participant_role($1,$2,'organizer') j`, [t, P(3)], { hint: 'not_organizer' })
    await fails('an outsider cannot change a role', 320, `select set_participant_role($1,$2,'organizer') j`, [t, P(3)], { hint: 'not_organizer' })
    await fails('a bad role is refused', 301, `select set_participant_role($1,$2,'king') j`, [t, P(3)], { hint: 'bad_role' })
    await fails('someone not on the trip cannot be given a role', 301, `select set_participant_role($1,$2,'organizer') j`, [t, P(9)], { hint: 'not_on_trip' })
    ok('an organiser can make someone else an organiser', !(await call(301, `select set_participant_role($1,$2,'organizer') j`, [t, P(2)])).e)
    eq('... they are one now', (await st(t, P(2))).r, 'organizer')
    ok('now the first organiser can step down', !(await call(301, `select set_participant_role($1,$2,'participant') j`, [t, P(1)])).e)
    ok('the system (no sign-in) is never blocked from removing the last organiser', !(await call(null, `update trip_participants set active=false where trip_id=$1 and user_id=$2`, [t, P(2)])).e)
    // DELETE
    await fails('a signed-in person cannot delete a participant row (no grant)', 301, `delete from trip_participants where trip_id=$1 and user_id=$2`, [t, P(3)], { code: '42501' })
    await fails('... not even their own', 303, `delete from trip_participants where trip_id=$1 and user_id=$2`, [t, P(3)], { code: '42501' })
    ok('the system can still delete a row', !(await call(null, `delete from trip_participants where trip_id=$1 and user_id=$2`, [t, P(3)])).e)
    // deleting the last organiser's row as the system is allowed (no sign-in); deleting a trip cascades
    ok('a whole trip can be deleted', !(await call(null, `delete from trips where id=$1`, [t])).e)
  }
  // two organisers demoting each other: the second one is refused (the lock serialises them; here, one after the other)
  {
    const t = await mkTrip(221)
    await addRow(t, P(1), 'organizer', 'confirmed'); await addRow(t, P(2), 'organizer', 'confirmed')
    ok('first of two organisers steps down', !(await call(301, `update trip_participants set role='participant' where trip_id=$1 and user_id=$2`, [t, P(1)])).e)
    await fails('the second cannot', 302, `update trip_participants set role='participant' where trip_id=$1 and user_id=$2`, [t, P(2)], { hint: 'last_organiser' })
  }

  // ======================================================================================================================================
  // 5. OFFERS
  // ======================================================================================================================================
  {
    const t = await mkTrip(230, { cap: 2 })
    await addRow(t, P(1), 'organizer', 'confirmed'); await addRow(t, P(2), 'participant', 'confirmed'); await addRow(t, P(3), 'participant', 'pending'); await addRow(t, P(4), 'participant', 'pending'); await addRow(t, P(5), 'participant', 'pending')
    await as(303, `update trip_participants set confirmation_status='confirmed' where trip_id=$1 and user_id=$2`, [t, P(3)])
    await as(304, `update trip_participants set confirmation_status='confirmed' where trip_id=$1 and user_id=$2`, [t, P(4)])
    await as(305, `update trip_participants set confirmation_status='confirmed' where trip_id=$1 and user_id=$2`, [t, P(5)])
    eq('setup: three people on the waitlist of a full trip', [(await st(t, P(3))).s, (await st(t, P(4))).s, (await st(t, P(5))).s], ['waitlist', 'waitlist', 'waitlist'])
    await fails('no offer while no place is free', 301, `select offer_waitlist_place($1,$2) j`, [t, P(3)], { hint: 'no_free_place' })
    await fails('a member cannot offer', 302, `select offer_waitlist_place($1,$2) j`, [t, P(3)], { hint: 'not_organizer' })
    await fails('anon cannot offer', 'anon', `select offer_waitlist_place($1,$2) j`, [t, P(3)], { code: '42501' })
    // a place frees up
    await as(302, `update trip_participants set confirmation_status='cancelled' where trip_id=$1 and user_id=$2`, [t, P(2)])
    await fails('someone who is not on the waitlist cannot be offered a place', 301, `select offer_waitlist_place($1,$2) j`, [t, P(2)], { hint: 'not_waitlisted' })
    await fails('a bad length is refused', 301, `select offer_waitlist_place($1,$2,0) j`, [t, P(3)], { hint: 'bad_hours' })
    const o = await call(301, `select offer_waitlist_place($1,$2) j`, [t, P(3)])
    ok('the organiser offers the free place', !o.e && !!o.r.j.expires_at, o.e?.message)
    const s3 = await st(t, P(3))
    ok('the offer lasts about 48 hours', !!s3.o && Math.abs(new Date(s3.o).getTime() - Date.now() - 48 * 3600e3) < 120e3, s3.o)
    eq('... and an activity row was written', (await own1(`select count(*)::int n from activity_feed where trip_id=$1 and verb='waitlist_offered'`, [t])).n, 1)
    await fails('with that place promised to a live offer, a second offer is refused', 301, `select offer_waitlist_place($1,$2) j`, [t, P(4)], { hint: 'no_free_place' })
    // the held place: the second in the queue cannot take it, the offered person can
    await as(304, `update trip_participants set confirmation_status='confirmed' where trip_id=$1 and user_id=$2`, [t, P(4)])
    eq('the place offered to someone else cannot be taken by another waitlister', (await st(t, P(4))).s, 'waitlist')
    ok('next_waitlist_candidate: nobody while the place is promised', (await call(301, `select next_waitlist_candidate($1) j`, [t])).r.j === null)
    await call(301, `select withdraw_waitlist_offer($1,$2) j`, [t, P(3)])
    eq('withdrawing the offer clears it', (await st(t, P(3))).o, null)
    ok('next_waitlist_candidate: the first in the queue once the offer is gone', (await call('svc', `select next_waitlist_candidate($1) j`, [t])).r.j === P(3))
    // an offer that ran out: lapse, then the next person goes first
    await own(`update trip_participants set waitlist_offer_expires_at = now() - interval '1 hour' where trip_id=$1 and user_id=$2`, [t, P(3)])
    eq('a member cannot lapse offers', (await call(303, `select lapse_expired_waitlist_offers($1) j`, [t])).e?.code, '42501')
    eq('the system lapses expired offers and says how many', (await call('svc', `select lapse_expired_waitlist_offers($1) j`, [t])).r.j, 1)
    const lp = await st(t, P(3))
    ok('... remembering when, and clearing the offer', lp.o === null && lp.l !== null)
    ok('the next offer goes to the next person, not the one whose offer ran out', (await call('svc', `select next_waitlist_candidate($1) j`, [t])).r.j === P(4))
    const o2 = await call(301, `select offer_waitlist_place($1,$2) j`, [t, P(4)])
    ok('the organiser offers it to them', !o2.e, o2.e?.message)
    // the person offered takes the place: offer and queue spot disappear
    await as(304, `update trip_participants set confirmation_status='confirmed' where trip_id=$1 and user_id=$2`, [t, P(4)])
    const taken = await st(t, P(4))
    eq('accepting an offer confirms and clears the queue state', [taken.s, taken.w, taken.o, taken.l], ['confirmed', null, null, null])
    // when everyone else has had a turn the lapsed person is offered again
    await own(`update trip_participants set confirmation_status='waitlist', waitlisted_at=now() where trip_id=$1 and user_id=$2`, [t, P(4)])
    await as(304, `update trip_participants set confirmation_status='declined' where trip_id=$1 and user_id=$2`, [t, P(4)])
    await own(`update trip_participants set waitlist_offer_lapsed_at = now() where trip_id=$1 and user_id=$2`, [t, P(5)])
    ok('everyone waiting has lapsed once: the queue order applies again (first by joining time)', (await call('svc', `select next_waitlist_candidate($1) j`, [t])).r.j === P(3))
    // tracking off / no capacity -> no offers, no candidate
    await own(`update trips set confirmation_enabled=false where id=$1`, [t])
    await fails('no offer when reply tracking is off', 301, `select offer_waitlist_place($1,$2) j`, [t, P(3)], { hint: 'no_capacity' })
    ok('no candidate either', (await call('svc', `select next_waitlist_candidate($1) j`, [t])).r.j === null)
  }

  // ======================================================================================================================================
  // 6. WHO CAN BE ADDED
  // ======================================================================================================================================
  {
    const A = await mkTrip(240), B = await mkTrip(241), C = await mkTrip(242)
    await addRow(A, P(13), 'organizer', 'confirmed'); await addRow(A, P(14), 'participant', 'confirmed')
    await addRow(B, P(13), 'participant', 'confirmed'); await addRow(B, P(15), 'participant', 'confirmed'); await addRow(B, P(14), 'participant', 'confirmed'); await addRow(B, P(16), 'participant', 'confirmed')
    await addRow(C, P(17), 'organizer', 'confirmed'); await addRow(C, P(18), 'participant', 'confirmed')
    await own(`update trip_participants set active=false where trip_id=$1 and user_id=$2`, [B, P(16)])   // P4 was removed from trip B: no longer shares it with P1
    await addRow(A, P(19), 'participant', 'cancelled'); await own(`update trip_participants set active=false where trip_id=$1 and user_id=$2`, [A, P(19)])
    await addRow(B, P(19), 'participant', 'confirmed')
    const list = await call(313, `select coalesce(jsonb_agg(to_jsonb(a) order by a.id), '[]'::jsonb) j from list_addable_people($1) a`, [A])
    const ids = list.r.j.map(x => x.id)
    ok('addable: someone from another shared trip (P3) is listed', ids.includes(P(15)), ids)
    ok('addable: someone already on this trip is not', !ids.includes(P(14)))
    ok('addable: a stranger (shares no trip) is not', !ids.includes(P(17)) && !ids.includes(P(18)))
    ok('addable: a person removed from the other trip is not "sharing" it', !ids.includes(P(16)))
    ok('addable: someone removed from THIS trip can be brought back, and is marked', list.r.j.find(x => x.id === P(19))?.was_removed === true)
    ok('addable: names only, no email', list.r.j.every(x => !('email' in x) && typeof x.full_name === 'string'))
    const adm = await call(10, `select count(*)::int n from list_addable_people($1)`, [A])
    ok('addable: the site admin sees everyone not on the trip', adm.r.n >= 20, adm.r?.n)
    await fails('addable: a member cannot ask', 314, `select 1 from list_addable_people($1)`, [A], { hint: 'not_organizer' })
    await fails('addable: anon cannot ask', 'anon', `select 1 from list_addable_people($1)`, [A], { code: '42501' })
    ok('add: an organiser adds someone from the list', !(await call(313, `select add_trip_participant($1,$2) j`, [A, P(15)])).e)
    const added = await st(A, P(15))
    eq('... as a participant with no reply yet', [added.a, added.r, added.s], [true, 'participant', 'pending'])
    ok('add: a removed person is brought back with a fresh reply', !(await call(313, `select add_trip_participant($1,$2) j`, [A, P(19)])).e && (await st(A, P(19))).s === 'pending' && (await st(A, P(19))).a === true)
    await fails('add: a stranger is refused', 313, `select add_trip_participant($1,$2) j`, [A, P(17)], { hint: 'not_addable' })
    await fails('add: a member cannot add', 314, `select add_trip_participant($1,$2) j`, [A, P(15)], { hint: 'not_organizer' })
    ok('add: the site admin can add anyone', !(await call(10, `select add_trip_participant($1,$2) j`, [A, P(17)])).e)
  }

  // ======================================================================================================================================
  // 7. INVITE LINKS
  // ======================================================================================================================================
  {
    const A = await mkTrip(250, { cap: 3 }), B = await mkTrip(251)
    await addRow(A, P(1), 'organizer', 'confirmed'); await addRow(A, P(2), 'participant', 'confirmed'); await addRow(B, P(11), 'organizer', 'confirmed')
    await fails('invite: a member cannot make a link', 302, `select * from create_trip_invitation($1)`, [A], { hint: 'not_organizer' })
    await fails('invite: the organiser of another trip cannot', 311, `select * from create_trip_invitation($1)`, [A], { hint: 'not_organizer' })
    await fails('invite: anon cannot', 'anon', `select * from create_trip_invitation($1)`, [A], { code: '42501' })
    await fails('invite: bad length is refused', 301, `select * from create_trip_invitation($1, 0, 14)`, [A], { hint: 'bad_max_uses' })
    await fails('invite: too many days is refused', 301, `select * from create_trip_invitation($1, 10, 90)`, [A], { hint: 'bad_days' })
    const mk = await call(301, `select * from create_trip_invitation($1, 2, 14)`, [A])
    ok('invite: an organiser makes a link', !mk.e && /^[A-Za-z0-9]{8,}$/.test(mk.r.code), mk.e?.message ?? mk.r)
    const L = mk.r
    const row = await own1(`select multi_use, used_by, max_uses, current_uses, status::text s, trip_id, created_by from invitations where id=$1`, [L.invitation_id])
    eq('invite: stored as a multi-use link for this trip with the organiser as maker', [row.multi_use, row.used_by, row.max_uses, row.current_uses, row.trip_id, row.created_by], [true, null, 2, 0, A, P(1)])
    ok('invite: it lasts about 14 days', Math.abs(new Date(L.expires_at).getTime() - Date.now() - 14 * 864e5) < 120e3)
    // the existing checks still see it as valid
    eq('invite: the existing validate_invitation_code accepts it', (await call('anon', `select is_valid v from validate_invitation_code($1)`, [L.code])).r.v, true)
    eq('invite: the existing preview shows the trip', (await call('anon', `select count(*)::int n from get_invitation_preview($1)`, [L.code])).r.n, 1)
    // the OLD single-use calls cannot burn it
    await call(303, `select mark_invitation_used($1,$2) j`, [L.invitation_id, P(3)])
    const after = await own1(`select used_by, current_uses from invitations where id=$1`, [L.invitation_id])
    eq('invite: the old mark_invitation_used cannot burn a multi-use link', [after.used_by, after.current_uses], [null, 0])
    // list
    const li = await call(301, `select jsonb_agg(to_jsonb(x)) j from list_trip_invitations($1) x`, [A])
    ok('invite: the organiser sees it with its state and maker', li.r.j.length === 1 && li.r.j[0].state === 'live' && li.r.j[0].created_by_name === 'Person 1', li.r.j)
    await fails('invite: a member cannot list', 302, `select * from list_trip_invitations($1)`, [A], { hint: 'not_organizer' })
    // join
    await fails('join: anon cannot', 'anon', `select join_trip_via_link($1) j`, [L.code], { code: '42501' })
    await fails('join: nobody can join as someone else', 303, `select join_trip_via_link($1,$2) j`, [L.code, P(4)], { hint: 'forbidden' })
    await fails('join: a wrong code is refused', 303, `select join_trip_via_link('NOPE0000') j`, [], { hint: 'not_found' })
    const j1 = await call(303, `select join_trip_via_link($1) j`, [L.code])
    ok('join: a signed-in person joins', !j1.e && j1.r.j.joined === true && j1.r.j.trip_id === A, j1.e?.message)
    const p3 = await st(A, P(3))
    eq('join: as an active participant with no reply yet', [p3.a, p3.s, (await own1(`select role::text r from trip_participants where trip_id=$1 and user_id=$2`, [A, P(3)])).r], [true, 'pending', 'participant'])
    eq('join: one use counted and one redemption recorded', [(await own1(`select current_uses c from invitations where id=$1`, [L.invitation_id])).c, (await own1(`select count(*)::int n from invitation_redemptions where invitation_id=$1`, [L.invitation_id])).n], [1, 1])
    const j1b = await call(303, `select join_trip_via_link($1) j`, [L.code])
    ok('join: doing it again changes nothing', !j1b.e && j1b.r.j.already_member === true && (await own1(`select current_uses c from invitations where id=$1`, [L.invitation_id])).c === 1)
    ok('join: a second person joins the same link', !(await call(304, `select join_trip_via_link($1) j`, [L.code])).e)
    eq('join: the limit is reached and the link switches itself off', (await own1(`select current_uses c, expires_at <= now() e from invitations where id=$1`, [L.invitation_id])), { c: 2, e: true })
    await fails('join: a third person is refused (used up)', 305, `select join_trip_via_link($1) j`, [L.code], { hint: 'used_up' })
    eq('join: the existing validate now says expired', (await call('anon', `select reason r from validate_invitation_code($1)`, [L.code])).r.r, 'expired')
    // revoke, expiry, removed people, single-use codes, the service role
    const M2 = (await call(301, `select * from create_trip_invitation($1, 10, 14)`, [A])).r
    await fails('revoke: a member cannot', 302, `select revoke_invitation($1) j`, [M2.invitation_id], { hint: 'not_organizer' })
    await fails('revoke: the organiser of another trip cannot', 311, `select revoke_invitation($1) j`, [M2.invitation_id], { hint: 'not_organizer' })
    ok('revoke: the organiser can', !(await call(301, `select revoke_invitation($1) j`, [M2.invitation_id])).e)
    ok('revoke: twice is fine', !(await call(301, `select revoke_invitation($1) j`, [M2.invitation_id])).e)
    await fails('join: a revoked link is refused', 306, `select join_trip_via_link($1) j`, [M2.code], { hint: 'revoked' })
    await fails('redeem_invitation refuses a switched-off link too (it cannot be used to get round join_trip_via_link)', 306, `select redeem_invitation($1) j`, [M2.code], { hint: 'invite_not_found' })
    await fails('redeem_invitation refuses a full link', 306, `select redeem_invitation($1) j`, [L.code], { hint: 'invite_not_found' })
    eq('revoke: the existing validate says expired and the preview is empty', [(await call('anon', `select reason r from validate_invitation_code($1)`, [M2.code])).r.r, (await call('anon', `select count(*)::int n from get_invitation_preview($1)`, [M2.code])).r.n], ['expired', 0])
    eq('revoke: the list shows it as revoked', (await call(301, `select state s from list_trip_invitations($1) x where x.id=$2`, [A, M2.invitation_id])).r.s, 'revoked')
    const M3 = (await call(301, `select * from create_trip_invitation($1, 10, 1)`, [A])).r
    await own(`update invitations set expires_at = now() - interval '1 minute' where id=$1`, [M3.invitation_id])
    await fails('join: an expired link is refused', 306, `select join_trip_via_link($1) j`, [M3.code], { hint: 'expired' })
    const M4 = (await call(301, `select * from create_trip_invitation($1, 10, 14)`, [A])).r
    await as(301, `update trip_participants set active=false where trip_id=$1 and user_id=$2`, [A, P(3)])
    await fails('join: someone an organiser removed cannot come back through a link', 303, `select join_trip_via_link($1) j`, [M4.code], { hint: 'removed' })
    const single = (await own1(`insert into invitations(trip_id,created_by) values ($1,$2) returning code`, [A, U(10)])).code
    await fails('join: a single-use admin code is not a link', 306, `select join_trip_via_link($1) j`, [single], { hint: 'not_a_link' })
    const noTrip = (await own1(`insert into invitations(created_by) values ($1) returning code`, [U(10)])).code
    await fails('join: nor is a single-use code tied to no trip (the app then uses redeem_invitation)', 306, `select join_trip_via_link($1) j`, [noTrip], { hint: 'not_a_link' })
    const sv = await call('svc', `select join_trip_via_link($1,$2) j`, [M4.code, P(8)])
    ok('join: the sign-up function (service role) can join a new account', !sv.e && (await st(A, P(8))).a === true, sv.e?.message)
    await fails('join: the service role must say who', 'svc', `select join_trip_via_link($1) j`, [M4.code], { hint: 'not_authenticated' })
    // a person who is already on the trip when the link is used up still gets sent there
    ok('join: an existing member is told so even when the link is used up', (await call(302, `select join_trip_via_link($1) j`, [L.code])).r?.j.already_member === true)
    // joining a full trip is fine: the reply is what is limited
    const full = (await call(301, `select * from create_trip_invitation($1, 10, 14)`, [A])).r
    ok('join: any number of people may join (places are limited by replying, not joining)', !(await call(309, `select join_trip_via_link($1) j`, [full.code])).e && !(await call(310, `select join_trip_via_link($1) j`, [full.code])).e)
    // the cap of 20 live links
    for (let i = 0; i < 20; i++) await call(301, `select * from create_trip_invitation($1, 5, 5)`, [A])
    await fails('invite: no more than 20 live links per trip', 301, `select * from create_trip_invitation($1, 5, 5)`, [A], { hint: 'too_many_links' })
    ok('invite: the site admin can still revoke any', !(await call(10, `select revoke_invitation($1) j`, [full.invitation_id])).e)
    ok('invite: the site admin makes a link too', !(await call(10, `select * from create_trip_invitation($1)`, [B])).e)
    // no direct access to the redemption table
    await fails('the redemption list is not readable by signed-in people', 301, `select * from invitation_redemptions`, [], { code: '42501' })
  }

  // ======================================================================================================================================
  // 7b. A removed or stepped-down organiser keeps no powers and no links (even the trip's creator)
  // ======================================================================================================================================
  {
    const C = await mkTrip(252, { creator: 1 })
    await addRow(C, P(1), 'organizer', 'confirmed'); await addRow(C, P(2), 'organizer', 'confirmed'); await addRow(C, P(4), 'organizer', 'confirmed'); await addRow(C, P(3), 'participant', 'confirmed')
    await own(`insert into trip_participants(trip_id,user_id,role,active,confirmation_status) values ($1,$2,'organizer',true,'pending') on conflict do nothing`, [C, U(10)])
    const link = async u => (await call(u, `select * from create_trip_invitation($1, 10, 14)`, [C])).r
    const l1 = await link(301), l2 = await link(302), l4 = await link(304), la = await link(10)
    const state = async l => (await own1(`select revoked_at is not null r, expires_at <= now() e, status::text s from invitations where id=$1`, [l.invitation_id]))
    // demotion
    ok('links: an organiser steps another down', !(await call(302, `select set_participant_role($1,$2,'participant') j`, [C, P(4)])).e)
    eq('links: the stepped-down organiser\'s link is switched off', await state(l4), { r: true, e: true, s: 'expired' })
    eq('links: the others stay live', [(await state(l1)).r, (await state(l2)).r, (await state(la)).r], [false, false, false])
    await fails('links: joining with the switched-off one is refused', 306, `select join_trip_via_link($1) j`, [l4.code], { hint: 'revoked' })
    await fails('links: the stepped-down organiser cannot make another', 304, `select * from create_trip_invitation($1)`, [C], { hint: 'not_organizer' })
    // removal of the trip's CREATOR
    ok('links: the creator is removed', !(await as(302, `update trip_participants set active=false where trip_id=$1 and user_id=$2`, [C, P(1)])).e)
    eq('links: the removed creator\'s link is switched off', (await state(l1)).r, true)
    eq('links: the other organiser\'s link still works', (await call(306, `select join_trip_via_link($1) j`, [l2.code])).r?.j.joined, true)
    await fails('removed creator: cannot make a link', 301, `select * from create_trip_invitation($1)`, [C], { hint: 'not_organizer' })
    await fails('removed creator: cannot list them', 301, `select * from list_trip_invitations($1)`, [C], { hint: 'not_organizer' })
    await fails('removed creator: cannot switch one off', 301, `select revoke_invitation($1) j`, [l2.invitation_id], { hint: 'not_organizer' })
    await fails('removed creator: cannot list names', 301, `select 1 from list_addable_people($1)`, [C], { hint: 'not_organizer' })
    await fails('removed creator: cannot add anyone', 301, `select add_trip_participant($1,$2) j`, [C, P(5)], { hint: 'not_organizer' })
    await fails('removed creator: cannot make themselves or anyone an organiser', 301, `select set_participant_role($1,$2,'organizer') j`, [C, P(3)], { hint: 'not_organizer' })
    await fails('removed creator: cannot offer a place', 301, `select offer_waitlist_place($1,$2) j`, [C, P(3)], { hint: 'not_organizer' })
    await fails('removed creator: cannot withdraw an offer', 301, `select withdraw_waitlist_offer($1,$2) j`, [C, P(3)], { hint: 'not_organizer' })
    await fails('removed creator: cannot ask who is next', 301, `select next_waitlist_candidate($1) j`, [C], { hint: 'not_organizer' })
    // a site admin's links are not the trip's to switch off
    await as(302, `update trip_participants set active=false where trip_id=$1 and user_id=$2`, [C, U(10)])
    eq('links: a site admin taken off the trip keeps their link (they can manage every trip anyway)', (await state(la)).r, false)
    // the system removing someone switches their link off too
    const l2b = await link(302)
    await own(`update trip_participants set active=false where trip_id=$1 and user_id=$2`, [C, P(2)])
    eq('links: removal by the system switches them off too', [(await state(l2)).r, (await state(l2b)).r], [true, true])
  }

  // ======================================================================================================================================
  // 8. GRANTS and the combined shape
  // ======================================================================================================================================
  {
    const fx = await own(`select p.proname n, has_function_privilege('anon', p.oid, 'EXECUTE') a, has_function_privilege('authenticated', p.oid, 'EXECUTE') u, has_function_privilege('service_role', p.oid, 'EXECUTE') s,
       exists (select 1 from pg_proc p2, aclexplode(coalesce(p2.proacl, acldefault('f', p2.proowner))) x where p2.oid = p.oid and x.grantee = 0 and x.privilege_type = 'EXECUTE') pub
       from pg_proc p where p.pronamespace='public'::regnamespace and p.proname = any ($1::text[])`, [['_capacity_check', 'enforce_capacity_limit', 'guard_participant_waitlist_columns', 'guard_last_organiser', 'guard_link_invitation_update',
      'offer_waitlist_place', 'withdraw_waitlist_offer', 'set_participant_role', 'list_addable_people', 'add_trip_participant', 'create_trip_invitation', 'revoke_invitation', 'list_trip_invitations', 'join_trip_via_link', 'next_waitlist_candidate', 'lapse_expired_waitlist_offers', '_assert_active_manager', 'revoke_links_of_former_organiser']])
    eq('grants: all 18 functions exist', fx.length, 18)
    eq('grants: none is open to anon or PUBLIC', fx.filter(f => f.a || f.pub).map(f => f.n), [])
    eq('grants: the trigger functions and the internal check are for nobody through the API', fx.filter(f => ['_capacity_check', 'enforce_capacity_limit', 'guard_participant_waitlist_columns', 'guard_last_organiser', 'guard_link_invitation_update', '_assert_active_manager', 'revoke_links_of_former_organiser'].includes(f.n) && f.u).map(f => f.n), [])
    eq('grants: lapse_expired_waitlist_offers is for the system only', fx.filter(f => f.n === 'lapse_expired_waitlist_offers').map(f => [f.u, f.s]), [[false, true]])
    eq('grants: every app-facing function is granted to signed-in people and the service role', fx.filter(f => ['offer_waitlist_place', 'set_participant_role', 'list_addable_people', 'create_trip_invitation', 'revoke_invitation', 'list_trip_invitations', 'join_trip_via_link'].includes(f.n)).every(f => f.u && f.s), true)
    eq('grants: the capacity trigger is the new one, on insert and on status / active changes', (await own1(`select pg_get_triggerdef(oid) d from pg_trigger where tgname='trigger_enforce_capacity' and tgrelid='trip_participants'::regclass`)).d.includes('UPDATE OF confirmation_status, active'), true)
  }

  // ---- L3: running 090000 again now would put back a redeem_invitation that accepts switched-off links
  {
    let msg = null
    try { await jwt(null); await db.exec(fs.readFileSync(M + '20261222090000_atomic_creates.sql', 'utf8')) } catch (e) { msg = e.message }
    ok('re-running 090000 after people is refused', !!msg && /would undo it/.test(msg), msg)
    eq('... redeem_invitation still refuses links', (await own1(`select prosrc ~ 'multi_use' m from pg_proc where proname='redeem_invitation'`)).m, true)
  }

  // ---- the rollback file puts the old trigger body back; the migration then applies again
  if (fs.existsSync(ROLLP)) {
    let m = null
    try { await jwt(null); await db.exec(fs.readFileSync(ROLLP, 'utf8')) } catch (e) { m = e.message }
    ok('rollback: the rollback file runs', m === null, m?.slice(0, 400))
    eq('rollback: the new functions and triggers are gone', (await own(`select proname from pg_proc where pronamespace='public'::regnamespace and proname in ('_capacity_check','offer_waitlist_place','join_trip_via_link','guard_last_organiser')`)).length, 0)
    eq('rollback: the capacity trigger is back to the old body (no lock, counts confirmed rows)', (await own1(`select prosrc ~ 'FOR NO KEY UPDATE' n from pg_proc where proname='enforce_capacity_limit'`)).n, false)
    let m2 = null
    try { await jwt(null); await db.exec(fs.readFileSync(MIGP, 'utf8')) } catch (e) { m2 = e.message }
    ok('rollback: the migration applies again afterwards', m2 === null, m2?.slice(0, 400))
  }
}
