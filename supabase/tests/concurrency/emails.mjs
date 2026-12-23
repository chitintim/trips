// TWO CONNECTIONS on tell_group and the two email switches (20261224100000), on the live-shaped database with every migration but the money lockdown.
//
//   TEST_PG_URL=postgres://postgres:postgres@localhost:5432/postgres node supabase/tests/concurrency/emails.mjs
//
// Needs a REAL Postgres 17; it creates (and first drops) its own database "emails_race". Without TEST_PG_URL the same scenarios run one after the other
// on PGlite: a smoke test of the scenario code and end states only, which proves nothing about locks.
import fs from 'node:fs'
import path from 'node:path'
import { ROOT, U } from '../lib/base.mjs'
import { pgAdapter } from '../lib/pgAdapter.mjs'
import { buildLiveDb, migrations, LIVE_NEWEST } from '../lib/liveDb.mjs'

const ITER = +(process.env.LOCKS_ITER ?? 25)
const REAL = !!process.env.TEST_PG_URL
const sleep = ms => new Promise(r => setTimeout(r, ms))
const rnd = (lo, hi) => lo + Math.floor(Math.random() * (hi - lo + 1))
let pass = 0, fail = 0
const ok = (label, cond, extra) => { if (cond) pass++; else { fail++; console.log('FAIL', label, extra === undefined ? '' : JSON.stringify(extra).slice(0, 700)) } }

const later = migrations().filter(f => f.slice(0, 14) > LIVE_NEWEST && !f.includes('money_lockdown'))
const applyLater = async db => { for (const f of later) { await db.exec(`BEGIN;\n${fs.readFileSync(path.join(ROOT, 'supabase/migrations', f), 'utf8')}\n;COMMIT;`); await db.exec('RESET ROLE; SET search_path = public, extensions') } }
let admin, conns
if (REAL) {
  const root = await pgAdapter(process.env.TEST_PG_URL)
  await root.exec('DROP DATABASE IF EXISTS emails_race WITH (FORCE)')
  await root.exec('CREATE DATABASE emails_race')
  await root.close()
  const url = new URL(process.env.TEST_PG_URL)
  url.pathname = '/emails_race'
  admin = await pgAdapter(url.href)
  ok('the live-shaped database builds', (await buildLiveDb({ target: admin })).problems.length === 0)
  await applyLater(admin)
  await admin.exec('ALTER DATABASE emails_race SET search_path = public, extensions')
  conns = [await pgAdapter(url.href), await pgAdapter(url.href)]
} else {
  const built = await buildLiveDb()
  ok('the live-shaped database builds', built.problems.length === 0, built.problems.slice(0, 5))
  admin = built.db
  await applyLater(admin)
  conns = [admin, admin]
}

const q = (sql, p) => admin.query(sql, p).then(r => r.rows)
const q1 = async (sql, p) => (await q(sql, p))[0]
const person = async n => { const id = U(4100 + n); await q(`insert into auth.users(id, email) values ($1, $2)`, [id, `race-${n}@invalid.example`]); return id }

// one transaction on its own connection, as a signed-in person ('svc' = the service role)
async function tx(conn, who, sql, params) {
  try {
    await conn.query('BEGIN')
    await conn.exec("SET LOCAL lock_timeout = '8s'; SET LOCAL statement_timeout = '30s'")
    const claims = who === 'svc' ? { role: 'service_role' } : { sub: who, role: 'authenticated' }
    await conn.query(`select set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true), set_config('request.jwt.claim.role', $3, true)`, [JSON.stringify(claims), claims.sub ?? '', claims.role])
    await conn.exec(`SET LOCAL ROLE ${claims.role}`)
    const r = await conn.query(sql, params)
    if (REAL) await conn.query(`select pg_sleep($1)`, [rnd(0, 30) / 1000])
    await conn.query('COMMIT')
    return { ok: true, row: r.rows[0] }
  } catch (e) {
    try { await conn.query('ROLLBACK') } catch { /* already aborted */ }
    return { ok: false, code: e.code, hint: e.hint, msg: e.message }
  }
}
async function race(label, allowed, a, b) {
  const run = async (i, [who, sql, params]) => { if (REAL) await sleep(rnd(0, 15)); return tx(conns[i], who, sql, params) }
  let res
  if (REAL) res = await Promise.all([run(0, a), run(1, b)])
  else if (rnd(0, 1)) { const x = await run(0, a); res = [x, await run(1, b)] } else { const y = await run(1, b); res = [await run(0, a), y] }
  for (const r of res) {
    if (r.ok) continue
    ok(`${label}: no deadlock`, r.code !== '40P01', r.msg)
    ok(`${label}: only an expected refusal`, allowed.includes(r.hint), r)
  }
  return res
}

const org = await person(1), org2 = await person(2), bob = await person(3)
await q(`update reminder_engine_config set mode = 'live'`)
const newTrip = async () => {
  const id = (await q1(`insert into trips(name, location, created_by, base_currency, start_date, end_date) values ('race', 'x', $1, 'GBP', current_date + 20, current_date + 23) returning id`, [org])).id
  await q(`insert into trip_participants(trip_id, user_id, role) values ($1, $2, 'organizer') on conflict (trip_id, user_id) do update set role = 'organizer'`, [id, org])
  await q(`insert into trip_participants(trip_id, user_id, role) values ($1, $2, 'organizer'), ($1, $3, 'participant')`, [id, org2, bob])
  return id
}
const TELL = `select tell_group($1, 'plan', $2, $3::uuid) j`
const count = async t => (await q1(`select count(*)::int n from trip_updates where trip_id = $1`, [t])).n
const uuid = () => crypto.randomUUID()

for (let it = 0; it < ITER; it++) {
  { // the third message of the day, from two organisers at once
    const t = await newTrip()
    for (let i = 0; i < 2; i++) await tx(conns[0], org, TELL, [t, 'n' + i, uuid()])
    const res = await race('last message x last message', ['daily_limit'], [org, TELL, [t, 'a', uuid()]], [org2, TELL, [t, 'b', uuid()]])
    ok('exactly one of the two is written', res.filter(r => r.ok).length === 1 && (await count(t)) === 3, res)
  }
  { // a double tap: the same id twice
    const t = await newTrip(), id = uuid()
    const call = [org, TELL, [t, 'once', id]]
    const res = await race('same message twice', [], call, call)
    ok('one row, and one answer says replayed', res.every(r => r.ok) && res.filter(r => r.row.j.replayed).length === 1 && (await count(t)) === 1, res)
  }
  { // archive against a message
    const t = await newTrip()
    const [a, m] = await race('archive x tell', ['archived', 'not_sending'], [org, `select set_trip_archived($1, true) j`, [t]], [org2, TELL, [t, 'late', uuid()]])
    ok('archived, and the message is there exactly when it was accepted', a.ok && (await count(t)) === (m.ok ? 1 : 0), { a, m })
    await q(`update trips set archived_at = null where id = $1`, [t])
  }
  { // the person changes one switch while an old email link stops the other, and somebody else tries theirs
    await q(`update users set email_notifications_enabled = true, personal_emails_enabled = true where id = $1`, [bob])
    const res = await race('own switch x unsubscribe link', [], [bob, `update users set personal_emails_enabled = false where id = $1`, [bob]], ['svc', `update users set email_notifications_enabled = false where id = $1`, [bob]])
    const u = await q1(`select email_notifications_enabled r, personal_emails_enabled p from users where id = $1`, [bob])
    ok('both changes are kept', res.every(r => r.ok) && u.r === false && u.p === false, { res, u })
    await race('somebody else\'s switch', [], [org, `update users set personal_emails_enabled = true where id = $1`, [bob]], [bob, `update users set email_notifications_enabled = true where id = $1`, [bob]])
    ok('only the person changes their own', (await q1(`select personal_emails_enabled p from users where id = $1`, [bob])).p === false)
  }
}
console.log(`emails concurrency (${REAL ? 'real Postgres' : 'sequential smoke test'}): ${pass} passed, ${fail} failed`)
for (const c of new Set(conns)) await c.close?.()
if (REAL) await admin.close?.()
process.exit(fail ? 1 : 0)
