// ======================================================================================================================================
// TIME ZONES (20261221110000): trips.time_zone + users.time_zone + set_my_time_zone() + the guard trigger. Stubs: base.mjs already has users and trips (no time_zone column).
// Runs after 80_idempotence and before 95_phase4 (sorted order). The migration is additive, so it leaves the shared database valid for the parts after it.
// ======================================================================================================================================
{
  const MIGH = M + '20261221110000_time_zones.sql'
  const PRE = fs.readFileSync(path.join(ROOT, 'supabase/rehearsal/20261221110000_time_zones_preflight.sql'), 'utf8')
  const q1h = async (sql, params) => (await db.query(sql, params)).rows[0]
  const qah = async (sql, params) => (await db.query(sql, params)).rows
  const TZA = '10000000-0000-0000-0000-000000940001'
  const UA = U(9401), UB = U(9402)
  await db.query(`insert into users(id, full_name, first_name) values ($1,'Tz Person A','A'), ($2,'Tz Person B','B') on conflict do nothing`, [UA, UB])
  await db.query(`insert into trips(id, name, created_by, start_date, end_date, location) values ($1,'Zone trip',$2,'2026-12-10','2026-12-11', 'nowhere') on conflict do nothing`, [TZA, UA])

  // ---- pre-flight: the worksheet groups A to C run before the apply and say "nothing here yet"
  // The WHOLE file runs before the apply (group D used to select trips.time_zone, which does not exist yet; the test used to cut the file there and so never ran it).
  // the shared stub trips table lacks two columns live has (the worksheet reads them)
  await db.exec(`ALTER TABLE trips ADD COLUMN IF NOT EXISTS location text, ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'gathering_interest'`)
  ok('preflight file has groups A-D', PRE.includes('-- D. WORKSHEET'))
  {
    const results = await db.exec(PRE)
    const sel = (Array.isArray(results) ? results : [results]).filter(r => r?.rows)
    eq('preflight A (pre-apply): no columns, no wrong type, no functions', [sel[0].rows[0].a_time_zone_columns, sel[0].rows[0].b_wrong_type, sel[0].rows[0].c_functions].map(Number), [0, 0, 0])
    ok('preflight B: time zone data is there', Number(sel[1].rows[0].b_zone_names) >= 100 && Number(sel[1].rows[0].b_known_defaults) === 4, sel[1].rows[0])
    eq('preflight C: no trigger of that name yet', sel[2].rows.length, 0)
    ok('preflight D (worksheet) runs before the apply and lists the trips', sel.length === 4 && sel[3].rows.some(r => r.id === TZA), sel.length)
  }

  // ---- the apply refuses a wrong state, loudly, and leaves nothing behind
  const bad = async (label, setup, want, undo) => {
    await db.exec(setup)
    let msg = null
    try { await db.exec(fs.readFileSync(MIGH, 'utf8')) } catch (e) { msg = e.message }
    await db.exec(undo)
    ok(label, !!msg && msg.includes(want), msg)
  }
  await bad('pre-flight: trips missing -> clear failure', 'ALTER TABLE trips RENAME TO trips_x', 'trips / users are missing', 'ALTER TABLE trips_x RENAME TO trips')
  await bad('pre-flight: a users.time_zone of another type -> clear failure', 'ALTER TABLE users ADD COLUMN time_zone int', 'another type', 'ALTER TABLE users DROP COLUMN time_zone')
  await bad('pre-flight: a trips.time_zone of another type -> clear failure', 'ALTER TABLE trips ADD COLUMN time_zone integer', 'another type', 'ALTER TABLE trips DROP COLUMN time_zone')
  await bad('pre-flight: set_my_time_zone taken with another signature -> clear failure', 'CREATE FUNCTION set_my_time_zone(a int, b int) RETURNS int LANGUAGE sql AS $$ select 1 $$', 'different signature', 'DROP FUNCTION set_my_time_zone(int, int)')
  await bad('pre-flight: _guard_time_zone taken with another signature -> clear failure', 'CREATE FUNCTION _guard_time_zone(a int) RETURNS int LANGUAGE sql AS $$ select 1 $$', 'different signature', 'DROP FUNCTION _guard_time_zone(int)')
  await bad('pre-flight: trips.id of another type -> clear failure', 'ALTER TABLE trips RENAME COLUMN id TO id_x', 'must be uuid', 'ALTER TABLE trips RENAME COLUMN id_x TO id')
  eq('nothing was created by the failed pre-flights', (await qah(`select 1 from information_schema.columns where table_schema='public' and column_name='time_zone'`)).length, 0)

  // ---- old clients: the full-row read and an ordinary write work before, and the same after
  const beforeCols = (await qah(`select column_name from information_schema.columns where table_schema='public' and table_name='trips' order by ordinal_position`)).map(r => r.column_name)
  await db.exec(fs.readFileSync(MIGH, 'utf8'))
  const afterCols = (await qah(`select column_name from information_schema.columns where table_schema='public' and table_name='trips' order by ordinal_position`)).map(r => r.column_name)
  eq('trips: exactly one new column, at the end', afterCols, [...beforeCols, 'time_zone'])
  eq('users and trips: time_zone is nullable text with no default', await qah(`select table_name t, data_type d, is_nullable n, column_default c from information_schema.columns where table_schema='public' and column_name='time_zone' order by table_name`),
    [{ t: 'trips', d: 'text', n: 'YES', c: null }, { t: 'users', d: 'text', n: 'YES', c: null }])
  ok('existing trips and users keep a NULL zone (no backfill)', (await q1h(`select count(*)::int n from trips where time_zone is not null`)).n === 0 && (await q1h(`select count(*)::int n from users where time_zone is not null`)).n === 0)
  { // an old client: select * on both tables as an authenticated person, and an update that does not name the column
    const r1 = await call(1, `select * from trips where id = $1`, [TZA])
    ok('old client: select * from trips works and now also carries time_zone: null', !r1.e && r1.r && 'time_zone' in r1.r && r1.r.time_zone === null, r1.e?.message)
    const r2 = await call(9401, `select * from users where id = $1`, [UA])   // reads their own row: the live policies on users (installed by the API surface part, which runs first) hide other people's
    ok('old client: select * from users works and carries time_zone: null', !r2.e && r2.r && r2.r.time_zone === null, r2.e?.message)
    const r3 = await call(null, `update trips set name = 'Zone trip renamed' where id = $1 returning name`, [TZA])
    ok('old client: an update that does not name time_zone works', !r3.e && r3.r?.name === 'Zone trip renamed', r3.e?.message)
    const r4 = await call(null, `insert into trips(id, name, created_by, start_date, end_date, location) values ($1,'Old insert',$2,'2027-01-01','2027-01-02', 'nowhere') returning time_zone`, ['10000000-0000-0000-0000-000000940002', UA])
    ok('old client: an insert that does not name time_zone works and leaves it NULL', !r4.e && r4.r?.time_zone === null, r4.e?.message)
  }

  // ---- idempotence: a second apply changes nothing
  const sig = async () => JSON.stringify(await qah(`select p.proname n, md5(p.prosrc) m, p.prosecdef d, p.provolatile v, coalesce(p.proconfig::text,'') c from pg_proc p where p.pronamespace='public'::regnamespace and p.proname in ('set_my_time_zone','_is_valid_time_zone','_guard_time_zone') order by 1`))
  const s1 = await sig()
  await db.exec(fs.readFileSync(MIGH, 'utf8'))
  eq('re-applying changes no function', await sig(), s1)
  eq('re-applying leaves exactly one guard trigger per table', await qah(`select c.relname t, count(*)::int n from pg_trigger g join pg_class c on c.oid=g.tgrelid where g.tgname='trg_guard_time_zone' and not g.tgisinternal group by 1 order by 1`), [{ t: 'trips', n: 1 }, { t: 'users', n: 1 }])

  // ---- shape and grants
  eq('functions: set_my_time_zone is security definer, volatile, pinned search_path; the helper is invoker and stable', (await qah(`select p.proname n, p.prosecdef d, p.provolatile v, coalesce(p.proconfig::text,'') c from pg_proc p where p.pronamespace='public'::regnamespace and p.proname in ('set_my_time_zone','_is_valid_time_zone') order by 1`)),
    [{ n: '_is_valid_time_zone', d: false, v: 's', c: '{"search_path=pg_catalog, pg_temp"}' }, { n: 'set_my_time_zone', d: true, v: 'v', c: '{"search_path=public, pg_temp"}' }])
  eq('grants: anon and PUBLIC have none; authenticated and service_role may call the RPC and the helper; the trigger function is for nobody',
    await qah(`select p.proname n, has_function_privilege('anon', p.oid,'EXECUTE') a, has_function_privilege('authenticated', p.oid,'EXECUTE') u, has_function_privilege('service_role', p.oid,'EXECUTE') s,
      (select count(*)::int from aclexplode(p.proacl) x where x.grantee = 0) pub from pg_proc p where p.pronamespace='public'::regnamespace and p.proname in ('set_my_time_zone','_is_valid_time_zone','_guard_time_zone') order by 1`),
    [{ n: '_guard_time_zone', a: false, u: false, s: true, pub: 0 }, { n: '_is_valid_time_zone', a: false, u: true, s: true, pub: 0 }, { n: 'set_my_time_zone', a: false, u: true, s: true, pub: 0 }])
  await fails('anon cannot call set_my_time_zone', 'anon', `select set_my_time_zone('Asia/Tokyo') j`, [], { code: '42501' })

  // ---- the validator
  const valid = async z => (await q1h(`select _is_valid_time_zone($1) v`, [z])).v
  for (const z of ['Asia/Hong_Kong', 'Europe/London', 'America/Los_Angeles', 'Pacific/Auckland', 'America/Argentina/Buenos_Aires', 'Pacific/Kiritimati', 'UTC', 'Etc/GMT+8', 'Asia/Kathmandu']) ok(`validator accepts ${z}`, await valid(z) === true)
  for (const z of ['Mars/Olympus', '', 'asia/hong_kong ', 'posix/Asia/Tokyo', 'right/Asia/Tokyo', 'EST5EDT', 'PST', 'GB', 'Asia/', '../etc/passwd', 'x'.repeat(100), null]) ok(`validator refuses ${JSON.stringify(z)}`, await valid(z) === false)

  // ---- set_my_time_zone
  const SET = (u, z) => call(u, `select set_my_time_zone($1) j`, [z])
  await fails('signed out (no JWT) -> not signed in', null, `select set_my_time_zone('Asia/Tokyo') j`, [], { code: '42501', hint: 'not_signed_in' })
  await fails('a signed-in person with no profile row -> no_profile', 9490, `select set_my_time_zone('Asia/Tokyo') j`, [], { code: '42501', hint: 'no_profile' })
  { const x = await SET(9401, 'Asia/Hong_Kong'); eq('sets the caller\'s own zone and returns it', [x.e?.message, x.r?.j], [undefined, 'Asia/Hong_Kong']) }
  eq('only the caller\'s row changed', await qah(`select id::text, time_zone from users where id = any($1::uuid[]) order by id::text collate "C"`, [[UA, UB]]), [{ id: UA, time_zone: 'Asia/Hong_Kong' }, { id: UB, time_zone: null }])
  { const x = await SET(9401, '  Asia/Tokyo  '); eq('surrounding spaces are trimmed', x.r?.j, 'Asia/Tokyo') }
  for (const z of ['Mars/Olympus', 'posix/Asia/Tokyo', 'EST5EDT', 'x'.repeat(100)]) await fails(`refuses ${z.slice(0, 20)} with its hint and a plain message`, 9401, `select set_my_time_zone($1) j`, [z], { code: '22023', hint: 'bad_time_zone', msg: 'That time zone is not one we know' })
  eq('a refused name left the stored zone alone', (await q1h(`select time_zone from users where id=$1`, [UA])).time_zone, 'Asia/Tokyo')
  { // unchanged = no write at all (the users table is on realtime): the row version does not move
    const before = (await q1h(`select xmin::text x from users where id=$1`, [UA])).x
    await SET(9401, 'Asia/Tokyo'); await SET(9401, ' Asia/Tokyo')
    eq('setting the value it already has writes nothing', (await q1h(`select xmin::text x from users where id=$1`, [UA])).x, before)
    await SET(9401, 'Asia/Kolkata')
    ok('a different value writes', (await q1h(`select xmin::text x from users where id=$1`, [UA])).x !== before)
  }
  { const x = await SET(9401, null); eq('NULL clears it', [x.r?.j, (await q1h(`select time_zone from users where id=$1`, [UA])).time_zone], [null, null]) }
  { await SET(9401, 'Europe/London'); const x = await SET(9401, ''); eq('empty text clears it too', [x.r?.j, (await q1h(`select time_zone from users where id=$1`, [UA])).time_zone], [null, null]) }
  { const x = await SET(9401, null); eq('clearing an already empty zone is fine', [x.e, x.r?.j], [undefined, null]) }

  // ---- direct writes (organisers update trips through the table; people update their own row): an unknown name is refused, a known one stored as typed
  await fails('trip: direct update to an unknown zone is refused', null, `update trips set time_zone = 'Mars/Olympus' where id = $1`, [TZA], { code: '22023', hint: 'bad_time_zone' })
  await fails('trip: direct insert with an unknown zone is refused', null, `insert into trips(id,name,created_by,time_zone, location) values ('10000000-0000-0000-0000-000000940003','x',$1,'Nowhere/Land', 'nowhere')`, [UA], { code: '22023', hint: 'bad_time_zone' })
  await fails('user: direct update to an unknown zone is refused', 9401, `update users set time_zone = 'posix/UTC' where id = $1`, [UA], { code: '22023', hint: 'bad_time_zone' })
  { const x = await call(null, `update trips set time_zone = 'Asia/Tokyo' where id = $1 returning time_zone`, [TZA]); eq('trip: a known zone is stored', x.r?.time_zone, 'Asia/Tokyo') }
  { const x = await call(null, `update trips set time_zone = 'Asia/Tokyo', name = 'again' where id = $1 returning time_zone`, [TZA]); eq('trip: re-sending the same zone along with other columns is fine', x.r?.time_zone, 'Asia/Tokyo') }
  { const x = await call(null, `update trips set time_zone = NULL where id = $1 returning time_zone`, [TZA]); eq('trip: clearing is fine', x.r?.time_zone, null) }
  { const x = await call(null, `insert into trips(id,name,created_by,time_zone, location) values ('10000000-0000-0000-0000-000000940004','with zone',$1,'Pacific/Auckland', 'nowhere') returning time_zone`, [UA]); eq('trip: an insert with a known zone is stored', x.r?.time_zone, 'Pacific/Auckland') }
  { const x = await call(9401, `update users set time_zone = 'Asia/Singapore' where id = $1 returning time_zone`, [UA]); eq('user: a known zone through the table is stored', x.r?.time_zone, 'Asia/Singapore') }
  { // a legacy row that holds a name the database later stops knowing must not block unrelated updates (the guard fires only when the value changes)
    await db.exec(`alter table trips disable trigger trg_guard_time_zone`); await db.query(`update trips set time_zone = 'Old/Gone' where id = $1`, [TZA]); await db.exec(`alter table trips enable trigger trg_guard_time_zone`)
    const x = await call(null, `update trips set name = 'still editable' where id = $1 returning name`, [TZA]); eq('a row with a stale zone name can still be edited', x.r?.name, 'still editable')
    await db.query(`update trips set time_zone = NULL where id = $1`, [TZA])
  }
  { // other columns' behaviour is untouched: the existing trips triggers (updated_at stand-in on expenses only in base) and the unrelated trip columns round-trip
    const x = await q1h(`select name, start_date::text s, end_date::text e from trips where id=$1`, [TZA]); eq('other trip columns unchanged', [x.s, x.e], ['2026-12-10', '2026-12-11'])
  }

  // ---- the rollback file: refuses while any zone is saved (nothing is lost by accident), then removes everything; the migration goes back on
  {
    const RB = fs.readFileSync(path.join(ROOT, 'supabase/rehearsal/20261221110000_time_zones_rollback.sql'), 'utf8')
    ok('rollback: starts with the transaction and both timeouts', /BEGIN;\s*SET LOCAL lock_timeout = '5s';\s*SET LOCAL statement_timeout = '60s';/.test(RB))
    await db.query(`update trips set time_zone = 'Asia/Tokyo' where id = $1`, [TZA])
    let msg = null; try { await db.exec(RB) } catch (e) { msg = e.message }
    try { await db.exec('ROLLBACK') } catch {}   // the failed batch left its transaction open
    ok('rollback: refuses while a trip has a time zone saved, and changes nothing', !!msg && msg.includes('have a time zone saved') && (await qah(`select 1 from pg_trigger where tgname='trg_guard_time_zone'`)).length === 2, msg)
    await db.query(`update trips set time_zone = NULL`); await db.query(`update users set time_zone = NULL`)
    await db.exec(RB)
    eq('rollback: functions, triggers and columns are gone', [(await qah(`select 1 from pg_proc where proname in ('set_my_time_zone','_guard_time_zone','_is_valid_time_zone')`)).length, (await qah(`select 1 from pg_trigger where tgname='trg_guard_time_zone'`)).length, (await qah(`select 1 from information_schema.columns where table_schema='public' and column_name='time_zone'`)).length], [0, 0, 0])
    ok('rollback: an old client reads and writes trips as before', !(await call(null, `update trips set name = 'after rollback' where id = $1`, [TZA])).e)
    await db.exec(fs.readFileSync(MIGH, 'utf8'))
    eq('the migration goes back on after a rollback', [(await qah(`select 1 from information_schema.columns where table_schema='public' and column_name='time_zone'`)).length, (await qah(`select 1 from pg_trigger where tgname='trg_guard_time_zone'`)).length], [2, 2])
  }
}
