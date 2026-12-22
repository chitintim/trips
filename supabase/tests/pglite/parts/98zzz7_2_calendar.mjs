// ======================================================================================================================================
// CALENDAR LINKS (20261223100000): the link table has no client access; a person makes, lists and switches off only their own links; calendar_feed() is for the service
// role, answers only for a live link of someone still on the trip, returns only what they can see and no costs, and writes only an hourly "last fetched" stamp.
// ======================================================================================================================================
{
  const MIGC = M + '20261223100000_calendar_links.sql'
  const q = async (sql, params) => { await jwt(null); return (await db.query(sql, params)).rows }
  const ME = 9701, OTHER = 9702, TC = '10000000-0000-0000-0000-00000000ca01'
  await jwt(null)
  await db.exec(`
    ALTER TABLE trips ADD COLUMN IF NOT EXISTS time_zone text, ADD COLUMN IF NOT EXISTS confirmation_deadline timestamptz, ADD COLUMN IF NOT EXISTS updated_at timestamptz DEFAULT now();
    ALTER TABLE places ADD COLUMN IF NOT EXISTS address text;
    CREATE TABLE IF NOT EXISTS planning_sections (id uuid primary key default gen_random_uuid(), trip_id uuid not null references trips(id) on delete cascade, title text not null default 'section', status text not null default 'not_started', vote_deadline timestamptz, updated_at timestamptz default now());
    ALTER TABLE planning_sections ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'not_started', ADD COLUMN IF NOT EXISTS vote_deadline timestamptz, ADD COLUMN IF NOT EXISTS updated_at timestamptz DEFAULT now();
    CREATE TABLE IF NOT EXISTS bookings (id uuid primary key default gen_random_uuid(), trip_id uuid not null references trips(id) on delete cascade, title text not null, booked_by uuid not null, status text not null default 'reserved', updated_at timestamptz default now());
    ALTER TABLE bookings ADD COLUMN IF NOT EXISTS vendor text, ADD COLUMN IF NOT EXISTS notes text, ADD COLUMN IF NOT EXISTS amount numeric(10,2), ADD COLUMN IF NOT EXISTS confirmation_ref text, ADD COLUMN IF NOT EXISTS booking_date date,
      ADD COLUMN IF NOT EXISTS end_date date, ADD COLUMN IF NOT EXISTS timeline_event_id uuid, ADD COLUMN IF NOT EXISTS place_id uuid;
    CREATE TABLE IF NOT EXISTS trip_actions (id uuid primary key default gen_random_uuid(), trip_id uuid not null, title text not null default 'a', created_by uuid, assigned_to uuid, deadline_kind text not null default 'fixed', due_date date, completed_at timestamptz, who_mode text, created_at timestamptz default now());
    ALTER TABLE trip_actions ADD COLUMN IF NOT EXISTS title text NOT NULL DEFAULT 'a', ADD COLUMN IF NOT EXISTS assigned_to uuid, ADD COLUMN IF NOT EXISTS deadline_kind text NOT NULL DEFAULT 'fixed', ADD COLUMN IF NOT EXISTS due_date date,
      ADD COLUMN IF NOT EXISTS completed_at timestamptz, ADD COLUMN IF NOT EXISTS who_mode text, ADD COLUMN IF NOT EXISTS created_at timestamptz DEFAULT now();
    CREATE TABLE IF NOT EXISTS trip_action_completions (action_id uuid, user_id uuid, trip_id uuid, completed_at timestamptz default now(), unique (action_id, user_id));
  `)
  for (const [id, name] of [[ME, 'Cal Me'], [OTHER, 'Cal Other']]) await db.query(`insert into users(id, full_name) values ($1,$2) on conflict (id) do nothing`, [U(id), name])
  await db.query(`insert into trips(id, name, location, created_by, start_date, end_date, time_zone, confirmation_enabled) values ($1,'Cal trip','Tokyo',$2, current_date + 10, current_date + 14, 'Asia/Tokyo', false)`, [TC, U(ME)])
  await db.query(`insert into trip_participants(trip_id,user_id,role,active) values ($1,$2,'organizer',true), ($1,$3,'participant',true)`, [TC, U(ME), U(OTHER)])
  const ins = (title, who, meta = {}) => db.query(`insert into trip_timeline_events(trip_id, event_date, start_time, title, participant_ids, metadata, description, created_by) values ($1, current_date + 11, '10:00', $2, $3, $4::jsonb, 'PRIVATE-DESC', $5)`, [TC, title, who, JSON.stringify(meta), U(ME)])
  await ins('for everyone', null, { cost: 'COST-SECRET' })
  await ins('just me', [U(ME)])
  await ins('just them', [U(OTHER)])
  await ins('my flight', [U(ME)], { travel_details: true, direction: 'arrival', flight_ref: 'BA5' })
  await ins('their flight', [U(OTHER)], { travel_details: true, direction: 'arrival' })
  await ins('unowned travel row', null, { travel_details: true, direction: 'arrival' })
  await db.query(`insert into bookings(trip_id, title, booked_by, status, booking_date, amount, confirmation_ref, notes) values ($1,'Hotel', $2, 'reserved', current_date + 10, 999.99, 'REF-SECRET', 'a note')`, [TC, U(ME)])
  await db.query(`insert into planning_sections(trip_id, section_type, title, vote_deadline) values ($1,'activities','Open q', now() + interval '2 days')`, [TC]).catch(async () => db.query(`insert into planning_sections(trip_id, title, vote_deadline) values ($1,'Open q', now() + interval '2 days')`, [TC]))
  const todo = async (title, assigned, who) => (await db.query(`insert into trip_actions(trip_id, title, created_by, assigned_to, who_mode, due_date) values ($1,$2,$3,$4,$5, current_date + 3) returning id`, [TC, title, U(ME), assigned, who])).rows[0].id
  await todo('mine', U(ME), null); await todo('theirs', U(OTHER), null); const all = await todo('everyone', null, null); await todo('up for grabs', null, 'anyone')

  await applyFile(MIGC, 'MIGC')
  await applyFile(MIGC, 'MIGC re-apply')

  eq('calendar table: RLS on, no policy, no client privilege', await q(`select relrowsecurity rls, (select count(*)::int from pg_policies where tablename='calendar_feed_links') pol, has_table_privilege('anon','calendar_feed_links','SELECT') a, has_table_privilege('authenticated','calendar_feed_links','SELECT') s, has_table_privilege('authenticated','calendar_feed_links','INSERT') i from pg_class where relname='calendar_feed_links'`), [{ rls: true, pol: 0, a: false, s: false, i: false }])
  const priv = async f => { const r = (await q(`select has_function_privilege('anon', $1, 'EXECUTE') a, has_function_privilege('authenticated', $1, 'EXECUTE') s, has_function_privilege('service_role', $1, 'EXECUTE') v`, [f]))[0]; return [r.a, r.s, r.v] }
  for (const f of ['public.calendar_link_create(uuid)', 'public.calendar_link_revoke(uuid)', 'public.calendar_links_list()']) eq(`grants: ${f} signed-in only`, await priv(f), [false, true, true])
  eq('grants: calendar_feed is the service role only', await priv('public.calendar_feed(text)'), [false, false, true])

  const make = async (who, trip) => (await call(who, `select calendar_link_create($1) j`, [trip])).r.j
  const feed = async token => (await call('svc', `select calendar_feed($1) j`, [jsSha(token)])).r.j
  const jsSha = t => crypto.createHash('sha256').update(t, 'utf8').digest('hex')
  await fails('a stranger cannot make a link for a trip they are not on', 9, `select calendar_link_create($1)`, [TC], { hint: 'not_participant' })
  await fails('anon cannot make a link', 'anon', `select calendar_link_create(null)`, [], { code: '42501' })

  const a = await make(ME, TC)
  ok('create: a 64-hex secret, stored only as its SHA-256', /^[0-9a-f]{64}$/.test(a.token) && (await q(`select token_hash from calendar_feed_links where id=$1`, [a.id]))[0].token_hash === jsSha(a.token))
  const f = await feed(a.token)
  const t = f.trips[0]
  eq('feed: everyone + own entries only; own travel only', t.events.map(e => e.title).sort(), ['for everyone', 'just me', 'my flight'])
  eq('feed: own and everyone to-dos only', t.todos.map(x => x.title).sort(), ['everyone', 'mine'])
  eq('feed: the open question and the booking', [t.questions.length, t.bookings.length], [1, 1])
  const text = JSON.stringify(f)
  ok('feed rows carry no cost, reference, description or address of a person', ['999.99', 'COST-SECRET', 'REF-SECRET', 'PRIVATE-DESC', '@'].every(s => !text.includes(s)), text.slice(0, 200))
  ok('the service role cannot be impersonated by a signed-in person', !!(await call(ME, `select calendar_feed($1)`, [jsSha(a.token)])).e)
  eq('feed: unknown hash gives nothing', await feed('0'.repeat(64)), null)

  // the stamp is written once an hour at most
  const seen = async () => (await q(`select last_fetched_at::text s, xmin::text x from calendar_feed_links where id=$1`, [a.id]))[0]
  const s1 = await seen(); await feed(a.token); const s2 = await seen()
  eq('a second read within the hour writes nothing', s2, s1)
  await q(`update calendar_feed_links set last_fetched_at = now() - interval '2 hours' where id=$1`, [a.id]); const s3 = await seen(); await feed(a.token)
  ok('after an hour the stamp moves', (await seen()).s !== s3.s)

  await db.query(`insert into trip_action_completions(action_id, user_id, trip_id) values ($1,$2,$3)`, [all, U(ME), TC])
  eq('a ticked to-do leaves the feed', (await feed(a.token)).trips[0].todos.map(x => x.title), ['mine'])
  const before = (await q(`select updated_at::text u from trip_actions where title='mine' and trip_id=$1`, [TC]))[0].u
  await q(`update trip_actions set title='mine' where title='mine' and trip_id=$1`, [TC])
  ok('an edited to-do gets a newer updated_at', (await q(`select updated_at::text u from trip_actions where title='mine' and trip_id=$1`, [TC]))[0].u > before)

  // own rows only
  eq('list: my links only', [(await call(ME, `select calendar_links_list() j`)).r.j.length, (await call(OTHER, `select calendar_links_list() j`)).r.j.length], [1, 0])
  eq('revoke: someone else cannot', (await call(OTHER, `select calendar_link_revoke($1) j`, [a.id])).r.j, false)
  ok('... and it still works', !!(await feed(a.token)))

  const b = await make(ME, TC)
  ok('a new link for the same trip switches the old one off', (await feed(a.token)) === null && !!(await feed(b.token)))
  const c = await make(ME, null)
  ok('the all-trips link is separate and lists the trip', !!(await feed(b.token)) && (await feed(c.token)).trips.some(x => x.id === TC) && (await feed(c.token)).scope === 'all')
  eq('revoke: my own', (await call(ME, `select calendar_link_revoke($1) j`, [b.id])).r.j, true)
  eq('a switched-off link gives nothing', await feed(b.token), null)

  const d = await make(OTHER, TC)
  await q(`update trip_participants set active=false where trip_id=$1 and user_id=$2`, [TC, U(OTHER)]).catch(e => ok('removing the other person from the trip', false, e.message))
  eq('no longer on the trip: the trip link stops', await feed(d.token), null)
  for (let i = 0; i < 40; i++) { const r = await call(OTHER, `select calendar_link_create(null) j`); if (r.e) { eq('making very many links in a day is refused', r.e.hint, 'too_many'); break } if (i === 39) ok('a cap on new links', false) }
  await applyFile(path.join(ROOT, 'supabase/rehearsal/20261223100000_calendar_links_rollback.sql'), 'calendar rollback')
  eq('rollback removes everything', (await q(`select to_regclass('public.calendar_feed_links') r, to_regprocedure('public.calendar_feed(text)') f`))[0], { r: null, f: null })
  // dry run of the generated live rehearsal (rollback-only) on this database: it must end in PASS and leave nothing behind
  await jwt(null)
  let out = ''
  // Flaky as written: feed.no_cost looks for the digits of the 4200 cost anywhere in the feed's text, and the feed carries random ids that now and then
  // contain them. Here it asks for what it means: no "cost" key, and no value that is 4200.
  const LOOSE = `v_feed::text NOT LIKE '%4200%'`
  const rehearsal = fs.readFileSync(path.join(ROOT, 'supabase/rehearsal/20261223100000_calendar_links_rehearsal.sql'), 'utf8')
  ok('the rehearsal still has the cost check this replaces', rehearsal.includes(LOOSE))
  const exact = rehearsal.replace(LOOSE, `v_feed::text NOT LIKE '%"cost"%' AND NOT jsonb_path_exists(v_feed, '$.** ? (@ == 4200 || @ == "4200")')`)
  try { await db.exec(exact) } catch (e) { out = e.message }
  await db.exec('ROLLBACK')
  ok('rehearsal ends in PASS', out.startsWith('REHEARSAL PASS'), out.slice(0, 900))
  eq('rehearsal left nothing behind', (await q(`select to_regclass('public.calendar_feed_links') r`))[0].r, null)
  await applyFile(MIGC, 'MIGC after rollback')
}
