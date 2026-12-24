// ======================================================================================================================================
// TRIP ESSENTIALS AND BOOKING FILES (20261224110000, P15), on a LIVE-SHAPED database of its own, with every 20261223 migration applied first, the money lockdown included
// (the livethird suite covers the other order, its rehearsal and its rollback). With TEST_PG_URL the races run on two real connections in a database "essentials_race";
// without it they run one after the other on PGlite, which proves the end states but nothing about locks.
// ======================================================================================================================================
{
  const live = await import('../../lib/liveDb.mjs')
  const REAL = !!process.env.TEST_PG_URL
  const MIG = 'supabase/migrations/20261224110000_essentials_and_booking_files.sql'
  let dbx, conns
  if (REAL) {
    const { pgAdapter } = await import('../../lib/pgAdapter.mjs')
    const root = await pgAdapter(process.env.TEST_PG_URL)
    await root.exec('DROP DATABASE IF EXISTS essentials_race WITH (FORCE)')
    await root.exec('CREATE DATABASE essentials_race')
    await root.close()
    const url = new URL(process.env.TEST_PG_URL)
    url.pathname = '/essentials_race'
    dbx = await pgAdapter(url.href)
    await live.buildLiveDb({ target: dbx })
    await dbx.exec('ALTER DATABASE essentials_race SET search_path = public, extensions')
    conns = [await pgAdapter(url.href), await pgAdapter(url.href)]
  } else {
    dbx = (await live.buildLiveDb()).db
    conns = [dbx, dbx]
  }
  const apply = async file => {
    await dbx.exec(`BEGIN; SET LOCAL money_lockdown.rehearsal = 'on';\n${fs.readFileSync(path.join(ROOT, file), 'utf8')}\n;COMMIT;`)
    await dbx.exec('RESET ROLE; SET search_path = public, extensions')
  }
  for (const f of live.migrations().filter(f => f.slice(0, 14) > live.LIVE_NEWEST && f.slice(0, 14) < '20261224')) await apply('supabase/migrations/' + f)
  await apply(MIG)
  await apply(MIG)   // re-runnable

  const claims = async (uid) => {
    const c = uid === 'svc' ? { role: 'service_role' } : uid === 'anon' ? { role: 'anon' } : uid ? { sub: uid, role: 'authenticated' } : null
    await dbx.query(`select set_config('request.jwt.claims', $1, false), set_config('request.jwt.claim.sub', $2, false), set_config('request.jwt.claim.role', $3, false)`, [c ? JSON.stringify(c) : '', c?.sub ?? '', c?.role ?? ''])
  }
  const own = async (sql, p) => { await dbx.exec('RESET ROLE'); await claims(null); return (await dbx.query(sql, p)).rows }
  const as = async (uid, sql, p) => {
    await dbx.exec('RESET ROLE'); await claims(uid)
    await dbx.exec(`SET storage.allow_delete_query = 'true'; SET ROLE ${uid === 'svc' ? 'service_role' : uid === 'anon' ? 'anon' : 'authenticated'}`)
    try { const r = await dbx.query(sql, p); return { r: r.rows[0], rows: r.rows, n: r.affectedRows ?? r.rowCount ?? r.rows.length } } catch (e) { return { e } } finally { await dbx.exec('RESET ROLE'); await claims(null) }
  }
  const refused = async (label, uid, hint, sql, p) => { const x = await as(uid, sql, p); ok(label, !!x.e && (x.e.hint === hint || x.e.code === hint), x.e ? [x.e.code, x.e.hint, x.e.message] : 'it was allowed'); return x }

  const P = n => U(200 + n)                         // seeded people: 1 organiser, 2 member, 3 second organiser, 4 on another trip only
  const ADMIN = live.ADMIN
  const T = n => `10000000-0000-0000-0000-000000e5${String(n).padStart(4, '0')}`
  const uuid = () => crypto.randomUUID()
  const trip = async (n, people) => {
    await own(`insert into trips(id,name,location,created_by,base_currency,start_date,end_date,confirmation_enabled) values ($1,$2,'x',$3,'GBP',current_date+30,current_date+33,true)`, [T(n), 'Essentials ' + n, P(people[0][0])])
    for (const [u, role] of people) await own(`insert into trip_participants(trip_id,user_id,role,confirmation_status) values ($1,$2,$3,'confirmed') on conflict (trip_id,user_id) do update set role = excluded.role, confirmation_status = 'confirmed'`, [T(n), P(u), role])
    return T(n)
  }
  const member = async (t, uid, { state, role, active, replies }) => {
    await own(`alter table trip_participants disable trigger user`); await own(`alter table trips disable trigger user`)
    await own(`update trips set confirmation_enabled = $2 where id = $1`, [t, replies])
    await own(`update trip_participants set confirmation_status = $3::confirmation_status, confirmed_at = case when $3::text = 'confirmed' then now() end, role = $4::participant_role, active = $5 where trip_id = $1 and user_id = $2`, [t, uid, state, role, active])
    await own(`alter table trip_participants enable trigger user`); await own(`alter table trips enable trigger user`)
  }
  const save = (uid, t, item, id = uuid()) => as(uid, `select save_trip_essential($1, $2::jsonb, $3) j`, [t, JSON.stringify(item), id])

  const t1 = await trip(1, [[1, 'organizer'], [2, 'participant'], [3, 'organizer']])
  const t2 = await trip(2, [[4, 'organizer']])
  const MARK = 'ZQ-SECRET-7719'
  const first = uuid()
  eq('essentials: an organiser adds one', (await save(P(1), t1, { kind: 'door', label: 'Front door', value: MARK + '-door' }, first)).r?.j, { id: first, created: true, replayed: false })
  eq('essentials: the same request again adds nothing', (await save(P(1), t1, { kind: 'door', label: 'Front door', value: MARK + '-door' }, first)).r?.j, { id: first, created: false, replayed: true })
  await save(P(3), t1, { kind: 'wifi', label: 'Wi-Fi', value: MARK + '-wifi' })

  // ---- who reads: every reply state x role x removed x site admin x replies on / off
  const STATES = ['pending', 'confirmed', 'declined', 'interested', 'conditional', 'waitlist', 'cancelled']
  const count = async uid => [(await as(uid, `select count(*)::int n from trip_essentials where trip_id = $1`, [t1])).r?.n, (await as(uid, `select get_trip_essentials($1) j`, [t1])).r?.j?.length ?? null]
  const wrong = []
  let combos = 0
  const plain = (await own(`select role::text r from users where id = $1`, [P(2)]))[0].r
  for (const admin of [false, true]) {
    await own(`alter table users disable trigger user`); await own(`update users set role = $2 where id = $1`, [P(2), admin ? 'admin' : plain]); await own(`alter table users enable trigger user`)
    for (const replies of [true, false]) for (const state of STATES) for (const role of ['participant', 'organizer']) for (const active of [true, false]) {
      await member(t1, P(2), { state, role, active, replies })
      const may = active && (role === 'organizer' || !replies || state === 'confirmed')
      const got = await count(P(2))
      combos++
      if (JSON.stringify(got) !== JSON.stringify(may ? [2, 2] : [0, null])) wrong.push({ admin, replies, state, role, active, got })
    }
  }
  eq('essentials: read rule, every combination', [combos, wrong.slice(0, 5)], [112, []])
  await own(`alter table users disable trigger user`); await own(`update users set role = $2 where id = $1`, [P(2), plain]); await own(`alter table users enable trigger user`)
  await member(t1, P(2), { state: 'confirmed', role: 'participant', active: true, replies: true })
  eq('essentials: a site admin who is not on the trip reads nothing', await count(ADMIN), [0, null])
  eq('essentials: a member of another trip reads nothing', await count(P(4)), [0, null])
  await refused('essentials: anon cannot read the table', 'anon', '42501', `select * from trip_essentials`)
  await refused('essentials: anon cannot call', 'anon', '42501', `select get_trip_essentials($1)`, [t1])

  // ---- who writes
  const item = { kind: 'other', label: 'x', value: MARK + '-x' }
  for (const [label, uid] of [['a participant', P(2)], ['a site admin not on the trip', ADMIN], ['an organiser of another trip', P(4)]]) {
    const x = await save(uid, t1, item)
    ok(`essentials: ${label} cannot write`, x.e?.hint === 'not_organizer', x.e?.message ?? 'allowed')
  }
  await refused('essentials: a participant cannot remove', P(2), 'not_organizer', `select delete_trip_essential($1)`, [first])
  await refused('essentials: no direct insert', P(1), '42501', `insert into trip_essentials(trip_id,kind,label,value) values ($1,'door','a','b')`, [t1])
  await refused('essentials: no direct update', P(1), '42501', `update trip_essentials set value = 'b'`)
  await refused('essentials: no direct delete', P(1), '42501', `delete from trip_essentials`)
  await member(t1, P(3), { state: 'confirmed', role: 'organizer', active: false, replies: true })
  ok('essentials: a removed organiser cannot write', (await save(P(3), t1, item)).e?.hint === 'not_organizer')
  await member(t1, P(3), { state: 'confirmed', role: 'organizer', active: true, replies: true })
  const bad = [{ kind: 'safe', label: 'a', value: MARK }, { kind: 'door', label: '  ', value: MARK }, { kind: 'door', label: 'x'.repeat(61), value: MARK }, { kind: 'door', label: 'a', value: MARK + 'y'.repeat(300) },
    { kind: 'door', label: 'a', value: { code: MARK } }, { kind: 'door', label: 'a', value: MARK, sort: 'first' }, { kind: 'door', label: 'a', value: MARK, trip_id: t2 }, { kind: 'door', label: 'a', value: MARK, id: MARK }]
  const messages = []
  for (const b of bad) { const x = await save(P(1), t1, b); messages.push(x.e?.hint === 'bad_essential' && !JSON.stringify([x.e.message, x.e.detail ?? '']).includes(MARK)) }
  eq('essentials: bad input refused, and no message carries the value', messages, bad.map(() => true))
  ok('essentials: an id of another trip is not moved', (await save(P(4), t2, { ...item, id: first })).e?.hint === 'gone')
  for (let i = 3; i <= 20; i++) await save(P(1), t1, item)
  ok('essentials: the 21st is refused', (await save(P(1), t1, item)).e?.hint === 'too_many')
  ok('essentials: but one of the 20 can still be changed', !(await save(P(1), t1, { ...item, id: first })).e)
  await as(P(1), `select set_trip_archived($1, true)`, [t1])
  ok('essentials: archived, not added', (await save(P(1), t1, { ...item, id: first })).e?.hint === 'archived')
  await refused('essentials: archived, not removed', P(1), 'archived', `select delete_trip_essential($1)`, [first])
  await as(P(1), `select set_trip_archived($1, false)`, [t1])

  // ---- booking files
  const file = async (uid, ext = 'pdf', age = '0 days') => {
    const name = `${uid}/bookings/${uuid()}.${ext}`
    const x = await as(uid, `insert into storage.objects(bucket_id, name, owner) values ('receipts', $1, $2)`, [name, uid])
    ok('files: upload into own booking folder', !x.e, x.e?.message)
    await own(`update storage.objects set created_at = now() - $2::interval where name = $1`, [name, age])
    return name
  }
  await refused('files: not into somebody else\'s folder', P(2), '42501', `insert into storage.objects(bucket_id, name) values ('receipts', $1)`, [`${P(1)}/bookings/${uuid()}.pdf`])
  const sees = async (uid, name) => (await as(uid, `select count(*)::int n from storage.objects where bucket_id = 'receipts' and name = $1`, [name])).r?.n
  const bk = (uid, id, t, doc, stamp = null) => as(uid, `select save_booking($1::jsonb, null, null, $2, $3) j`, [JSON.stringify({ ...(stamp ? {} : { trip_id: t }), title: 'Stay', document_url: doc }), id, stamp])
  const stamp = async id => (await own(`select updated_at::text u from bookings where id = $1`, [id]))[0].u
  const queued = async name => (await own(`select reason from storage_cleanup_queue where path = $1 and done_at is null`, [name]))[0]?.reason ?? null

  const ticket = await file(P(1))
  const b1 = uuid()
  ok('files: attached by the person who uploaded it', !(await bk(P(1), b1, t1, ticket)).e)
  ok('files: a second organiser may save the booking with the same file', !(await bk(P(3), b1, t1, ticket, await stamp(b1))).e)
  // review 115 section 3.1: ONE rule for codes and booking files, every state x role x removed x site admin x replies on / off; only the uploader differs
  const fileWrong = []
  let pairs = 0
  for (const admin of [false, true]) {
    await own(`alter table users disable trigger user`); await own(`update users set role = $2 where id = $1`, [P(2), admin ? 'admin' : plain]); await own(`alter table users enable trigger user`)
    for (const replies of [true, false]) for (const state of STATES) for (const role of ['participant', 'organizer']) for (const active of [true, false]) {
      await member(t1, P(2), { state, role, active, replies })
      const may = active && (role === 'organizer' || !replies || state === 'confirmed')
      const got = [await sees(P(2), ticket), (await count(P(2)))[0] > 0 ? 1 : 0]
      pairs++
      if (got[0] !== (may ? 1 : 0) || got[0] !== got[1]) fileWrong.push({ admin, replies, state, role, active, got })
    }
  }
  eq('files: open exactly when the codes are readable, every combination', [pairs, fileWrong.slice(0, 5)], [112, []])
  await own(`alter table users disable trigger user`); await own(`update users set role = $2 where id = $1`, [P(2), plain]); await own(`alter table users enable trigger user`)
  await member(t1, P(2), { state: 'declined', role: 'participant', active: true, replies: true })
  const mineOwn = await file(P(2))
  eq('files: the uploader always opens their own, not going included', [await sees(P(2), mineOwn), await sees(P(2), ticket)], [1, 0])
  eq('files: the booking itself stays visible to everybody active', (await as(P(2), `select count(*)::int n from bookings where id = $1`, [b1])).r?.n, 1)
  await member(t1, P(2), { state: 'confirmed', role: 'participant', active: true, replies: true })
  // the codes can be written well before the trip (it is 30 days off here) and somebody going reads them then; when the app shows them is the app's rule
  eq('essentials: written and read before the trip', (await count(P(2)))[0] > 0, true)
  await member(t1, P(2), { state: 'confirmed', role: 'participant', active: false, replies: true })
  eq('files: removed, not any more', await sees(P(2), ticket), 0)
  await member(t1, P(2), { state: 'confirmed', role: 'participant', active: true, replies: true })
  eq('files: a member of another trip, and a site admin, do not', [await sees(P(4), ticket), await sees(ADMIN, ticket)], [0, 0])
  eq('files: anon does not', await sees('anon', ticket), 0)

  // the attack: point something of one's own at a file one should not have. P(4) organises t2.
  const b2 = uuid()
  await bk(P(4), b2, t2, null)
  const receipt = `${P(1)}/receipt_1_abc.jpg`
  await own(`insert into storage.objects(bucket_id, name, owner) values ('receipts', $1, $2)`, [receipt, P(1)])
  await own(`insert into expenses(trip_id,paid_by,amount,currency,description,receipt_url) values ($1,$2,5,'GBP','x',$3)`, [t1, P(1), receipt])
  const otherReceiptTrip = await sees(P(4), receipt)
  const attacks = [['another trip\'s booking file', ticket], ['another trip\'s receipt', receipt], ['a file that is not there', `${P(4)}/bookings/${uuid()}.pdf`],
    ['own folder, not a booking file', `${P(4)}/receipt_9.jpg`], ['a path trick', `${P(4)}/bookings/../${ticket}`], ['something executable', `${P(4)}/bookings/${uuid()}.html`]]
  for (const [what, doc] of attacks) {
    const viaSave = await bk(P(4), uuid(), t2, doc)
    const viaDirect = await as(P(4), `update bookings set document_url = $2 where id = $1`, [b2, doc])
    const viaInsert = await as(P(4), `insert into bookings(trip_id,title,booked_by,status,document_url) values ($1,'x',$2,'reserved',$3)`, [t2, P(4), doc])
    eq(`files: refused for ${what} (save_booking, update, insert)`, [viaSave.e?.hint, viaDirect.e?.hint, viaInsert.e?.hint], ['bad_file', 'bad_file', 'bad_file'])
  }
  const sec = (await own(`insert into planning_sections(trip_id,title,section_type) values ($1,'q','activities') returning id`, [t2]))[0].id
  const opt = (await own(`insert into options(section_id,title) values ($1,'o') returning id`, [sec]))[0].id
  const viaMark = await as(P(4), `select mark_booked($1, $2::jsonb)`, [opt, JSON.stringify({ title: 'x', document_url: ticket })])
  eq('files: mark_booked takes only http(s), as before', viaMark.e?.hint, 'invalid_booking')
  eq('files: still unreadable after all that', [await sees(P(4), ticket), await sees(P(4), receipt), otherReceiptTrip], [0, 0, 0])
  // somebody who has left knows the path: an expense of their own trip does not open it
  await member(t1, P(2), { state: 'confirmed', role: 'participant', active: false, replies: true })
  await own(`insert into trip_participants(trip_id,user_id,role) values ($1,$2,'participant') on conflict do nothing`, [t2, P(2)])
  await own(`insert into expenses(trip_id,paid_by,amount,currency,description,receipt_url) values ($1,$2,5,'GBP','x',$3)`, [t2, P(2), ticket])
  eq('files: an expense pointing at a booking file opens nothing', [await sees(P(2), ticket), await sees(P(4), ticket)], [0, 0])
  await own(`delete from expenses where receipt_url = $1`, [ticket])
  await member(t1, P(2), { state: 'confirmed', role: 'participant', active: true, replies: true })
  // own file, already used
  const mine = await file(P(4))
  ok('files: own file attaches', !(await bk(P(4), uuid(), t2, mine)).e)
  eq('files: the same file on a second booking is refused', (await bk(P(4), uuid(), t2, mine)).e?.hint, 'bad_file')
  const spent = await file(P(4))
  await own(`insert into expenses(trip_id,paid_by,amount,currency,description,receipt_url) values ($1,$2,5,'GBP','x',$3)`, [t2, P(4), spent])
  eq('files: a file an expense uses is refused', (await bk(P(4), uuid(), t2, spent)).e?.hint, 'bad_file')
  ok('files: an http(s) link is kept as it was', !(await bk(P(4), uuid(), t2, 'https://example.invalid/booking')).e)

  // delete rule
  await member(t1, P(1), { state: 'confirmed', role: 'organizer', active: false, replies: true })
  eq('files: the uploader, taken off the trip, cannot delete a file a booking uses', (await as(P(1), `delete from storage.objects where name = $1`, [ticket])).n, 0)
  await member(t1, P(1), { state: 'confirmed', role: 'organizer', active: true, replies: true })

  // replaced, removed, put back, booking deleted, never saved
  const second = await file(P(1), 'jpg')
  ok('files: replaced', !(await bk(P(1), b1, t1, second, await stamp(b1))).e)
  eq('files: the old one is queued', await queued(ticket), 'booking_file_replaced')
  ok('files: put back', !(await bk(P(1), b1, t1, ticket, await stamp(b1))).e)
  eq('files: ... and no longer queued, the other now is', [await queued(ticket), await queued(second)], [null, 'booking_file_replaced'])
  await bk(P(1), b1, t1, null, await stamp(b1))
  eq('files: removed from the booking, queued', await queued(ticket), 'booking_file_replaced')
  const third = await file(P(1))
  await bk(P(1), b1, t1, third, await stamp(b1))
  await as(P(1), `delete from bookings where id = $1`, [b1])
  eq('files: booking deleted, queued', await queued(third), 'booking_deleted')
  const young = await file(P(1), 'pdf', '23 hours'), old = await file(P(1), 'pdf', '25 hours')
  await own(`select queue_orphaned_booking_files()`)
  eq('files: never saved, queued after a day and not before', [await queued(young), await queued(old), await queued(mine), await queued(receipt)], [null, 'booking_file_never_saved', null, null])
  await refused('files: the orphan job is not callable by a person', P(1), '42501', `select queue_orphaned_booking_files()`)
  eq('files: the job is scheduled', (await own(`select count(*)::int n from cron.job where jobname = 'queue-orphan-booking-files'`))[0].n, 1)

  // account deletion keeps a file a booking uses
  const t3 = await trip(3, [[5, 'organizer'], [6, 'organizer']])
  const kept = await file(P(6))
  ok('files: a second organiser attaches theirs', !(await bk(P(6), uuid(), t3, kept)).e)
  const gone = await as('svc', `select delete_account($1, $1) j`, [P(6)])
  eq('files: deleting that account keeps the booking\'s file', [gone.r?.j?.ok, gone.r?.j?.kept_receipts], [true, [kept]])
  eq('files: and the trip still opens it', await sees(P(5), kept), 1)

  // ---- no value anywhere else, after all of the above
  const tables = await own(`select n.nspname s, c.relname t from pg_class c join pg_namespace n on n.oid = c.relnamespace where c.relkind in ('r','p') and n.nspname in ('public','storage','auth','cron') order by 1, 2`)
  const found = []
  for (const { s, t } of tables) if ((await own(`select count(*)::int n from "${s}"."${t}" x where x::text like $1`, ['%' + MARK + '%']))[0].n) found.push(`${s}.${t}`)
  eq('essentials: the values are in their own table and nowhere else', [tables.length > 30, found], [true, ['public.trip_essentials']])

  // ---- deleting the trip takes both
  const t4 = await trip(4, [[7, 'organizer']])
  const last = await file(P(7))
  await bk(P(7), uuid(), t4, last)
  await save(P(7), t4, { kind: 'door', label: 'd', value: 'v' })
  const del = await as(P(7), `select delete_trip($1, 'Essentials 4') j`, [t4])
  eq('trip deleted: its file queued and counted, its essentials gone', [del.r?.j?.files_to_remove, await queued(last), (await own(`select count(*)::int n from trip_essentials where trip_id = $1`, [t4]))[0].n], [1, 'trip_deleted', 0])

  // ---- two people at once
  const tx = async (conn, uid, sql, p) => {
    try {
      await conn.query('BEGIN')
      await conn.query(`select set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true), set_config('request.jwt.claim.role', 'authenticated', true)`, [JSON.stringify({ sub: uid, role: 'authenticated' }), uid])
      await conn.exec('SET LOCAL ROLE authenticated')
      const r = await conn.query(sql, p)
      if (REAL) await conn.query('select pg_sleep(0.05)')
      await conn.query('COMMIT')
      return { r: r.rows[0] }
    } catch (e) { try { await conn.query('ROLLBACK') } catch {} return { e } }
  }
  const both = async (a, b) => {
    await dbx.exec('RESET ROLE'); await claims(null)
    if (REAL) return Promise.all([tx(conns[0], ...a), tx(conns[1], ...b)])
    return [await tx(conns[0], ...a), await tx(conns[1], ...b)]
  }
  const addSql = `select save_trip_essential($1, '{"kind":"other","label":"r","value":"v"}', $2) j`
  await own(`delete from trip_essentials where id = (select id from trip_essentials where trip_id = $1 limit 1)`, [t1])
  const last20 = await both([P(1), addSql, [t1, uuid()]], [P(3), addSql, [t1, uuid()]])
  eq('race: two organisers add the 20th at once, one is told it is full', [last20.map(x => x.e?.hint ?? 'ok').sort(), (await own(`select count(*)::int n from trip_essentials where trip_id = $1`, [t1]))[0].n], [['ok', 'too_many'], 20])
  const one = (await own(`select id from trip_essentials where trip_id = $1 limit 1`, [t1]))[0].id
  const [ed, rm] = await both([P(1), `select save_trip_essential($1, $2::jsonb, $3) j`, [t1, JSON.stringify({ id: one, kind: 'other', label: 'r', value: 'v2' }), uuid()]], [P(3), `select delete_trip_essential($1) j`, [one]])
  ok('race: change against remove, removed in the end and the changer either saved first or is told', !rm.e && (!ed.e || ed.e.hint === 'gone') && !(await own(`select 1 from trip_essentials where id = $1`, [one])).length, [ed.e?.message, rm.e?.message])
  const shared = await file(P(1))
  const attach = id => [P(1), `select save_booking($1::jsonb, null, null, $2) j`, [JSON.stringify({ trip_id: t1, title: 'r', document_url: shared }), id]]
  const two = await both(attach(uuid()), attach(uuid()))
  eq('race: one file, two bookings at once, one is refused', [two.map(x => x.e?.hint ?? 'ok').sort(), (await own(`select count(*)::int n from bookings where document_url = $1`, [shared]))[0].n], [['bad_file', 'ok'], 1])

  if (REAL) for (const c of conns) await c.close()
  await dbx.close?.()
}
