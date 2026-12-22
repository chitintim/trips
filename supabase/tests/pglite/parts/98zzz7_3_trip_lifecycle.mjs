// ======================================================================================================================================
// ARCHIVE, DELETE AND LEAVE A TRIP (20261223110000, package T3). Applied on the shared database after the second release's migrations.
// "Concurrent" leave + payment confirmation is checked as both orderings (this database has one connection); leave_trip locks the person's payments while it decides.
// ======================================================================================================================================
{
  const MIGL = M + '20261223110000_trip_lifecycle.sql'
  const ROLLL = path.join(ROOT, 'supabase/rehearsal/20261223110000_trip_lifecycle_rollback.sql')
  const own = async (sql, params) => { await jwt(null); return (await db.query(sql, params)).rows }
  const own1 = async (sql, params) => (await own(sql, params))[0]
  const ownx = async sql => { await jwt(null); return db.exec(sql) }
  const P = n => U(9800 + n)
  const TR = n => `10000000-0000-0000-0000-0000000d${String(n).padStart(4, '0')}`
  const admin = 10

  // live shapes the earlier stubs left out: the carried-balance source column and the foreign keys that make a deleted trip take its rows with it
  await ownx(`ALTER TABLE settlement_carryovers ADD COLUMN IF NOT EXISTS source_trip_id uuid;
    CREATE TABLE IF NOT EXISTS comments (id uuid primary key default gen_random_uuid(), option_id uuid references options(id) on delete cascade, section_id uuid references planning_sections(id) on delete cascade, user_id uuid, content text not null default 'x');
    CREATE TABLE IF NOT EXISTS trip_notes (id uuid primary key default gen_random_uuid(), trip_id uuid not null, user_id uuid);
    GRANT ALL ON comments, trip_notes TO authenticated, service_role;`)
  for (const t of ['trip_participants', 'settlements', 'bookings', 'activity_feed', 'planning_sections', 'trip_actions', 'trip_notes', 'notifications', 'places', 'trip_timeline_events', 'invitations', 'expenses']) {
    await ownx(`DO $f$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.${t}'::regclass AND contype = 'f' AND confrelid = 'public.trips'::regclass) THEN
        ALTER TABLE public.${t} ADD CONSTRAINT t3_${t}_trip_fk FOREIGN KEY (trip_id) REFERENCES public.trips(id) ON DELETE CASCADE NOT VALID;
      END IF; END $f$`)
  }

  await ownx(`DROP POLICY IF EXISTS t3_trips_update ON trips; CREATE POLICY t3_trips_update ON trips FOR UPDATE USING (created_by = auth.uid() OR is_trip_organizer(id, auth.uid()));
    DROP POLICY IF EXISTS t3_trips_select ON trips; CREATE POLICY t3_trips_select ON trips FOR SELECT USING (true);`)

  // ---- the rollback-only rehearsal passes on the pre-migration state and leaves nothing behind
  {
    const snap = async () => JSON.stringify(await own(`select (select count(*) from trips) t, (select count(*) from users) u, (select count(*) from trip_participants) p, (select count(*) from expenses) e,
      (select count(*) from pg_proc where pronamespace='public'::regnamespace) f, (select count(*) from pg_trigger where not tgisinternal) g`))
    const before = await snap()
    let msg = null
    try { await jwt(null); await db.exec(fs.readFileSync(path.join(ROOT, 'supabase/rehearsal/20261223110000_trip_lifecycle_rehearsal.sql'), 'utf8')) } catch (e) { msg = e.message }
    try { await db.exec('ROLLBACK') } catch {}
    ok('lifecycle rehearsal ends in REHEARSAL PASS', !!msg && msg.startsWith('REHEARSAL PASS'), msg?.slice(0, 2500))
    ok('lifecycle rehearsal leaves nothing behind', before === (await snap()))
    let pm = null
    try { await jwt(null); await db.exec(fs.readFileSync(path.join(ROOT, 'supabase/rehearsal/20261223110000_trip_lifecycle_preflight.sql'), 'utf8')) } catch (e) { pm = e.message }
    ok('lifecycle pre-flight runs', pm === null, pm)
  }

  for (const k of [1, 2]) { let m = null; try { await jwt(null); await db.exec(fs.readFileSync(MIGL, 'utf8')) } catch (e) { m = e.message }; ok(`lifecycle apply #${k}`, m === null, m?.slice(0, 600)) }

  for (let i = 1; i <= 12; i++) await own(`insert into users(id,role,full_name,first_name) values ($1,'member',$2,$3) on conflict (id) do nothing`, [P(i), 'Life ' + i, 'L' + i])
  const u = i => 9800 + i
  const mkTrip = async (n, people, { creator = 1, start = '2027-03-01', end = '2027-03-05', name = 'Life ' + n } = {}) => {
    await own(`insert into trips(id,name,location,created_by,base_currency,start_date,end_date) values ($1,$2,'x',$3,'GBP',$4,$5)`, [TR(n), name, P(creator), start, end])
    for (const [i, role] of people) await own(`insert into trip_participants(trip_id,user_id,role,active,confirmation_status) values ($1,$2,$3,true,'pending')`, [TR(n), P(i), role])
    return TR(n)
  }
  const spend = async (trip, payer, others, amount, receipt = null) => {
    const e = (await own1(`insert into expenses(trip_id,paid_by,amount,currency,description,receipt_url) values ($1,$2,$3,'GBP','dinner',$4) returning id`, [trip, P(payer), amount, receipt])).id
    for (const i of others) await own(`insert into expense_splits(expense_id,user_id,amount) values ($1,$2,$3)`, [e, P(i), (amount / others.length).toFixed(2)])
    return e
  }
  const pay = async (trip, from, to, amount, status) => (await own1(`insert into settlements(trip_id,from_user_id,to_user_id,amount,currency,status,settled_at,created_by) values ($1,$2,$3,$4,'GBP',$5,now(),$2) returning id`, [trip, P(from), P(to), amount, status])).id
  const row = async (trip, i) => own1(`select active a, role::text r, confirmation_status::text s, left_at l, hidden_at h from trip_participants where trip_id=$1 and user_id=$2`, [trip, P(i)])

  // ---------------- archive
  {
    const t = await mkTrip(1, [[1, 'organizer'], [2, 'participant'], [3, 'participant']])
    const e = await spend(t, 1, [1, 2], 40)
    const s = await pay(t, 2, 1, 20, 'marked_paid')
    await fails('a member cannot archive', u(2), `select set_trip_archived($1, true)`, [t], { hint: 'not_organizer' })
    await fails('nobody writes archived_at directly', u(1), `update trips set archived_at = now() where id=$1`, [t], { hint: 'use_rpc' })
    ok('the organiser archives', !(await call(u(1), `select set_trip_archived($1, true)`, [t])).e)
    ok('archived_at is set', (await own1(`select archived_at a from trips where id=$1`, [t])).a !== null)
    await fails('archived: no new expense', u(2), `insert into expenses(trip_id,paid_by,amount,currency,description) values ($1,$2,5,'GBP','x')`, [t, P(2)], { hint: 'archived' })
    await fails('archived: no expense edit', u(1), `update expenses set amount = 50 where id=$1`, [e], { hint: 'archived' })
    await fails('archived: no split change (found through the expense)', u(1), `delete from expense_splits where expense_id=$1`, [e], { hint: 'archived' })
    await fails('archived: no new payment', u(2), `insert into settlements(trip_id,from_user_id,to_user_id,amount,currency,status,settled_at,created_by) values ($1,$2,$3,1,'GBP','marked_paid',now(),$2)`, [t, P(2), P(1)], { hint: 'archived' })
    await fails('archived: no reply change', u(3), `update trip_participants set confirmation_status='confirmed' where trip_id=$1 and user_id=$2`, [t, P(3)], { hint: 'archived' })
    await mkTrip(90, [[1, 'organizer'], [4, 'participant']])   // so that person 4 can be added, and only the archive refuses
    await fails('archived: no new person', u(1), `select add_trip_participant($1,$2)`, [t, P(4)], { hint: 'archived' })
    await fails('archived: no invite link', u(1), `select * from create_trip_invitation($1)`, [t], { hint: 'archived' })
    await fails('archived: no trip edit', u(1), `update trips set name = 'z' where id=$1`, [t], { hint: 'archived' })
    await fails('archived: no plan edit', u(1), `insert into trip_timeline_events(trip_id,event_date,title,created_by) values ($1,'2027-03-02','x',$2)`, [t, P(1)], { hint: 'archived' })
    await fails('archived: the service role cannot add people either (public links)', 'svc', `insert into trip_participants(trip_id,user_id) values ($1,$2)`, [t, P(5)], { hint: 'archived' })
    ok('archived: a payment already marked paid can still be confirmed', !(await call(u(1), `update settlements set status='confirmed' where id=$1`, [s])).e)
    ok('archived: the system can still write (exchange rates)', !(await call('svc', `update expenses set rate_source='auto' where id=$1`, [e])).e)
    ok('archived: an organiser can still change a role', !(await call(u(1), `select set_participant_role($1,$2,'organizer')`, [t, P(3)])).e)
    ok('archived: a member can hide it', !(await call(u(2), `select set_trip_hidden($1, true)`, [t])).e)
    ok('archived: a member can still leave', !(await call(u(3), `update trip_participants set active=false where trip_id=$1 and user_id=$2`, [t, P(3)])).e)
    const dash = (await as(u(2), `select my_dashboard() j`)).rows[0].j.find(x => x.trip.id === t)
    eq('dashboard: hidden, and nothing needs me', [dash.hidden, dash.attention, dash.trip.archived_at !== null], [true, 0, true])
    ok('unarchive', !(await call(u(1), `select set_trip_archived($1, false)`, [t])).e)
    ok('after unarchive the trip can be changed again', !(await call(u(1), `update trips set name = 'Life 1b' where id=$1`, [t])).e)
  }

  // ---------------- hide
  {
    const t = await mkTrip(2, [[1, 'organizer'], [2, 'participant']], { start: '2099-01-01', end: '2099-01-05' })
    await fails('an unfinished trip cannot be hidden', u(2), `select set_trip_hidden($1, true)`, [t], { hint: 'not_finished' })
    await fails('a stranger cannot hide', u(3), `select set_trip_hidden($1, true)`, [t], { hint: 'not_on_trip' })
  }

  // ---------------- leave
  {
    const t = await mkTrip(10, [[1, 'organizer'], [2, 'participant'], [3, 'participant']])
    await spend(t, 1, [1, 2], 24)
    const chk = (await as(u(2), `select trip_leave_check($1) j`, [t])).rows[0].j
    eq('leave check: the balance is in the way', [chk.can_leave, chk.blockers.map(b => b.code), Number(chk.blockers[0].net_minor)], [false, ['balance'], -1200])
    await fails('leaving with a balance is refused', u(2), `select leave_trip($1)`, [t], { hint: 'cannot_leave', msg: 'open balance' })
    await fails('the only organiser cannot leave', u(1), `select leave_trip($1)`, [t], { hint: 'cannot_leave', msg: 'only organiser' })
    // the payment is marked paid: still in the way until it is confirmed (leave + confirm, both orders)
    const s = await pay(t, 2, 1, 12, 'marked_paid')
    await fails('a payment in progress is in the way', u(2), `select leave_trip($1)`, [t], { msg: 'payment involving you' })
    await as(u(1), `update settlements set status='confirmed' where id=$1`, [s])
    await own(`insert into trip_actions(trip_id,title,created_by,assigned_to) values ($1,'book it',$2,$3)`, [t, P(1), P(2)])
    ok('after the confirmation the person can leave', !(await call(u(2), `select leave_trip($1)`, [t])).e)
    const r = await row(t, 2)
    eq('left: inactive, cancelled, marked as left', [r.a, r.s, r.l !== null], [false, 'cancelled', true])
    eq('left: the unfinished to-do is released', (await own1(`select assigned_to a from trip_actions where trip_id=$1`, [t])).a, null)
    ok('a trip I left is not in my list', !(await as(u(2), `select my_dashboard() j`)).rows[0].j.some(x => x.trip.id === t))
    ok('leaving twice is not an error', !(await call(u(2), `select leave_trip($1)`, [t])).e)
    await fails('a confirmation cannot put a leaver back', u(2), `update trip_participants set active=true where trip_id=$1 and user_id=$2`, [t, P(2)], { hint: 'forbidden' })
    // back in through a live link; a removed person cannot, and cannot fake having left
    const code = (await as(u(1), `select code from create_trip_invitation($1)`, [t])).rows[0].code
    ok('a person who left can come back through a link', !(await call(u(2), `select join_trip_via_link($1)`, [code])).e)
    eq('... active, no reply yet, not marked as left', Object.values(await row(t, 2)).slice(0, 4), [true, 'participant', 'pending', null])
    await as(u(1), `update trip_participants set active=false where trip_id=$1 and user_id=$2`, [t, P(3)])
    await call(u(3), `update trip_participants set left_at = now() where trip_id=$1 and user_id=$2`, [t, P(3)])
    await fails('a removed person cannot rejoin by claiming to have left', u(3), `select join_trip_via_link($1)`, [code], { hint: 'removed' })
    // two organisers: one may go, and is no longer an organiser when re-added
    await as(u(1), `select set_participant_role($1,$2,'organizer')`, [t, P(2)])
    ok('with two organisers one can leave', !(await call(u(2), `select leave_trip($1)`, [t])).e)
    eq('... and keeps no role', (await row(t, 2)).r, 'participant')
    await fails('not on the trip', u(5), `select leave_trip($1)`, [t], { msg: 'not on this trip' })
  }
  // frozen trip: the same rounding tolerance as "remove a person" (one minor unit, plus one per expense in another currency)
  {
    const t = await mkTrip(11, [[1, 'organizer'], [2, 'participant']])
    const e = await spend(t, 1, [2], 0.02)
    await own(`update expenses set currency='EUR', fx_rate=1, base_currency_amount=0.02 where id=$1`, [e])
    await fails('2p is a balance while the trip is not frozen', u(2), `select leave_trip($1)`, [t], { hint: 'cannot_leave' })
    await own(`update trips set settlement_snapshot = '{}'::jsonb where id=$1`, [t])
    ok('a 2p residual on a frozen trip does not block leaving', !(await call(u(2), `select leave_trip($1)`, [t])).e)
  }
  // leave every trip that allows it (account deletion)
  {
    const a = await mkTrip(20, [[1, 'organizer'], [6, 'participant']])
    const b = await mkTrip(21, [[6, 'organizer']], { creator: 6 })
    await fails('not for somebody else', u(1), `select leave_all_trips($1)`, [P(6)], { hint: 'forbidden' })
    const x = (await call('svc', `select leave_all_trips($1) j`, [P(6)]))
    ok('leave_all_trips runs for the service role', !x.e, x.e?.message)
    eq('left one, blocked on the one they alone organise', [x.r.j.left, x.r.j.blocked.map(v => [v.trip_id, v.blockers[0].code])], [[a], [[b, 'last_organiser']]])
  }

  // ---------------- a creator who left no longer lists the trip
  {
    const t = await mkTrip(22, [[7, 'organizer'], [8, 'organizer']], { creator: 7 })
    await as(u(7), `select leave_trip($1)`, [t])
    ok('creator left: gone from their list', !(await as(u(7), `select my_dashboard() j`)).rows[0].j.some(x => x.trip.id === t))
    await fails('... and they can no longer delete it', u(7), `select delete_trip($1,'Life 22')`, [t], { hint: 'not_allowed' })
  }

  // ---------------- delete
  {
    await fails('the table delete is closed to clients', u(1), `delete from trips where id=$1`, [TR(10)], { code: '42501' })
    const t = await mkTrip(30, [[1, 'organizer'], [2, 'participant']], { name: 'Ski Week' })
    const other = await mkTrip(31, [[1, 'organizer']])
    await spend(t, 1, [1, 2], 10, `${P(1)}/a.jpg`)
    await spend(t, 1, [1], 10, `${P(1)}/shared.jpg`)
    await spend(other, 1, [1], 10, `${P(1)}/shared.jpg`)
    await fails('a member cannot delete', u(2), `select delete_trip($1,'Ski Week')`, [t], { hint: 'not_allowed' })
    const chk = (await as(u(1), `select trip_delete_check($1) j`, [t])).rows[0].j
    eq('delete check: money and another person -> archive instead', [chk.can_delete, chk.reason, chk.override_available, chk.counts.expenses], [false, 'has_money', false, 2])
    await fails('money + others: refused', u(1), `select delete_trip($1,'Ski Week')`, [t], { hint: 'archive_instead' })
    await fails('a creator cannot use the test override', u(1), `select delete_trip($1,'Ski Week',true)`, [t], { hint: 'archive_instead' })
    await fails('the admin cannot override while a real person is on it', admin, `select delete_trip($1,'Ski Week',true)`, [t], { hint: 'archive_instead' })
    await fails('a member cannot mark accounts as test accounts', u(2), `select set_user_test_flag($1,true)`, [P(2)], { hint: 'forbidden' })
    await call(u(2), `update users set is_test = true where id=$1`, [P(2)])
    eq('... not even their own, directly', (await own1(`select is_test t from users where id=$1`, [P(2)])).t, false)
    await as(admin, `select set_user_test_flag($1,true)`, [P(1)])
    await as(admin, `select set_user_test_flag($1,true)`, [P(2)])
    eq('admin check: the override is offered for a test-only trip', (await as(admin, `select trip_delete_check($1) j`, [t])).rows[0].j.override_available, true)
    await fails('without asking for the override the rule still holds', admin, `select delete_trip($1,'Ski Week')`, [t], { hint: 'archive_instead' })
    await fails('the name must match', admin, `select delete_trip($1,'Ski',true)`, [t], { hint: 'wrong_name' })
    await own(`insert into trip_actions(trip_id,title,created_by) values ($1,'x',$2)`, [t, P(1)])
    await own(`insert into invitation_redemptions(invitation_id,user_id,trip_id) select id, $2, trip_id from invitations where trip_id = $1 limit 1`, [t, P(2)]).catch(() => {})
    await as(admin, `select set_trip_archived($1, true)`, [t])
    const del = await call(admin, `select delete_trip($1,' ski week ',true) j`, [t])
    ok('the admin deletes an archived test trip with the override', !del.e, del.e?.message)
    const tables = (await own(`select c.table_name n from information_schema.columns c join information_schema.tables tb using (table_schema, table_name) where c.table_schema='public' and c.column_name='trip_id' and c.data_type='uuid' and tb.table_type='BASE TABLE' and c.table_name not in ('ai_usage','ai_budget_reservations')`)).map(x => x.n)
    const left = []
    for (const n of tables) if ((await own1(`select count(*)::int c from "${n}" where trip_id=$1`, [t])).c) left.push(n)
    eq('nothing of the trip is left in any table with a trip_id', left, [])
    eq('its files are queued, the one another trip uses is not', (await own(`select path from storage_cleanup_queue where source_trip=$1 order by path`, [t])).map(x => x.path), [`${P(1)}/a.jpg`])
    await as(admin, `select set_user_test_flag($1,false)`, [P(1)])
    await as(admin, `select set_user_test_flag($1,false)`, [P(2)])

    // nobody else was ever on it: money does not stop the creator
    const solo = await mkTrip(32, [[1, 'organizer']], { name: 'Just me' })
    await spend(solo, 1, [1], 10)
    ok('a solo trip with money can be deleted by its creator', !(await call(u(1), `select delete_trip($1,'Just me')`, [solo])).e)
    // someone was on it once (removed), no money: deletable
    const empty = await mkTrip(33, [[1, 'organizer'], [2, 'participant']], { name: 'Empty' })
    ok('no money: deletable even with other people', !(await call(u(1), `select delete_trip($1,'Empty')`, [empty])).e)
    // a carried balance always blocks
    const src = await mkTrip(34, [[1, 'organizer']], { name: 'Source' })
    await own(`insert into settlement_carryovers(trip_id,source_trip_id,from_user_id,to_user_id,amount,currency,created_by) values ($1,$2,$3,$4,1,'GBP',$3)`, [other, src, P(1), P(2)])
    await fails('a balance carried into another trip blocks', u(1), `select delete_trip($1,'Source')`, [src], { hint: 'archive_instead', msg: 'carried' })
    await own(`delete from settlement_carryovers where source_trip_id=$1`, [src])
  }

  // ---------------- the rollback file applies, and the migration applies again on top of it
  { let m = null
    try { await jwt(null); await db.exec(fs.readFileSync(ROLLL, 'utf8')); await db.exec(fs.readFileSync(MIGL, 'utf8')) } catch (e) { m = e.message }
    ok('lifecycle rollback, then apply again', m === null, m?.slice(0, 600)) }
}
