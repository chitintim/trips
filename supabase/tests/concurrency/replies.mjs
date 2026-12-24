// REAL two-connection races for replying for somebody else (20261224120000, set_reply_for), on a LIVE-SHAPED database with every migration applied except the money lockdown.
//
//   TEST_PG_URL=postgres://postgres:postgres@localhost:5432/postgres node supabase/tests/concurrency/replies.mjs
//
// Needs a REAL Postgres 17; it creates (and first drops) its own database "replies_race". Without TEST_PG_URL it runs the same scenarios one after the other on PGlite, in random order:
// a smoke test of the scenario code and end states only, which proves nothing about locks. Each scenario runs LOCKS_ITER times (default 25).
// Asserted every time: no deadlock, no lock timeout, only the expected refusals, never more going than places, and a mark only on a reply the organiser really wrote.
import { HOTFIX_AT } from '../lib/hotfixAt.mjs'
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

// ---- the database
let admin, conns
const third = migrations().filter(f => f.slice(0, 14) > LIVE_NEWEST && !f.includes('lockdown'))
const applyThird = async db => { for (const f of third) { await db.exec(`BEGIN;\n${HOTFIX_AT}${fs.readFileSync(path.join(ROOT, 'supabase/migrations', f), 'utf8')}\n;COMMIT;`); await db.exec('RESET ROLE; SET search_path = public, extensions') } }
if (REAL) {
  const root = await pgAdapter(process.env.TEST_PG_URL)
  await root.exec('DROP DATABASE IF EXISTS replies_race WITH (FORCE)')
  await root.exec('CREATE DATABASE replies_race')
  await root.close()
  const url = new URL(process.env.TEST_PG_URL)
  url.pathname = '/replies_race'
  admin = await pgAdapter(url.href)
  const built = await buildLiveDb({ target: admin })
  ok('the live-shaped database builds', built.problems.length === 0, built.problems.slice(0, 5))
  await applyThird(admin)
  await admin.exec('ALTER DATABASE replies_race SET search_path = public, extensions')
  conns = [await pgAdapter(url.href), await pgAdapter(url.href)]
} else {
  const built = await buildLiveDb()
  ok('the live-shaped database builds', built.problems.length === 0, built.problems.slice(0, 5))
  admin = built.db
  await applyThird(admin)
  conns = [admin, admin]
}

const q = (sql, p) => admin.query(sql, p).then(r => r.rows)
const q1 = async (sql, p) => (await q(sql, p))[0]
const person = async n => {
  const id = U(3000 + n)
  await q(`insert into auth.users(id, email) values ($1, $2)`, [id, `race-${n}@invalid.example`])
  return id
}

// one transaction on its own connection, as a signed-in person ('svc' = the service role)
async function tx(conn, who, sql, params, holdMs) {
  try {
    await conn.query('BEGIN')
    await conn.exec("SET LOCAL lock_timeout = '8s'; SET LOCAL statement_timeout = '30s'")
    const claims = who === 'svc' ? { role: 'service_role' } : { sub: who, role: 'authenticated' }
    await conn.query(`select set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true), set_config('request.jwt.claim.role', $3, true)`, [JSON.stringify(claims), claims.sub ?? '', claims.role])
    await conn.exec(`SET LOCAL ROLE ${claims.role}`)
    const r = await conn.query(sql, params)
    if (holdMs) await conn.query(`select pg_sleep($1)`, [holdMs / 1000])
    await conn.query('COMMIT')
    return { ok: true, row: r.rows[0] }
  } catch (e) {
    try { await conn.query('ROLLBACK') } catch { /* already aborted */ }
    return { ok: false, code: e.code, hint: e.hint, msg: e.message }
  }
}

// two calls at once. `allowed`: hints or codes a side may be refused with
const seen = {}
async function race(label, allowed, a, b) {
  const run = async (i, [who, sql, params]) => { if (REAL) await sleep(rnd(0, 15)); return tx(conns[i], who, sql, params, REAL ? rnd(0, 30) : 0) }
  let res
  if (REAL) res = await Promise.all([run(0, a), run(1, b)])
  else if (rnd(0, 1)) { const x = await run(0, a); res = [x, await run(1, b)] } else { const y = await run(1, b); res = [await run(0, a), y] }
  for (const r of res) {
    if (r.ok) continue
    const key = `${label}: ${r.hint || r.code}`
    seen[key] = (seen[key] ?? 0) + 1
    ok(`${label}: no deadlock`, r.code !== '40P01', r.msg)
    ok(`${label}: only an expected refusal`, allowed.includes(r.hint) || allowed.includes(r.code), r)
  }
  return res
}

const org = await person(1), anna = await person(2), ben = await person(3), cat = await person(4)
const newTrip = async (cap, rows) => {
  const id = (await q1(`insert into trips(name, location, created_by, start_date, end_date, base_currency, confirmation_enabled, capacity_limit)
    values ('race', 'x', $1, current_date + 30, current_date + 33, 'GBP', true, $2) returning id`, [org, cap])).id
  await q(`insert into trip_participants(trip_id, user_id, role) values ($1, $2, 'organizer') on conflict (trip_id, user_id) do update set role = 'organizer'`, [id, org])
  for (const [who, status, offer] of rows) {
    await q(`insert into trip_participants(trip_id, user_id) values ($1, $2)`, [id, who])
    if (status !== 'pending') await q(`update trip_participants set confirmation_status = $3::confirmation_status, waitlist_offer_expires_at = now() + $4::interval where trip_id = $1 and user_id = $2`, [id, who, status, offer ?? null])
  }
  return id
}
const mine = (who, trip, status) => [who, `update trip_participants set confirmation_status = $3::confirmation_status, confirmation_note = null where trip_id = $1 and user_id = $2`, [trip, who, status]]
const theirs = (trip, who, status) => [org, `select set_reply_for($1, $2, $3) s`, [trip, who, status]]
const state = async trip => Object.fromEntries((await q(`select user_id, confirmation_status::text s, reply_set_by b from trip_participants where trip_id = $1`, [trip])).map(r => [r.user_id, r]))
const going = s => Object.values(s).filter(r => r.s === 'confirmed').length

for (let it = 0; it < ITER; it++) {
  // the last place: the person takes it while the organiser writes down somebody else
  {
    const t = await newTrip(1, [[anna, 'pending'], [ben, 'pending']])
    const [a, b] = await race('last place', [], mine(anna, t, 'confirmed'), theirs(t, ben, 'confirmed'))
    const s = await state(t)
    ok('last place: both calls succeed', a.ok && b.ok, [a, b])
    ok('last place: one is going, one waits', going(s) === 1 && Object.values(s).filter(r => r.s === 'waitlist').length === 1, s)
    ok('last place: the mark is only on the written-down reply', s[anna].b === null && s[ben].b === org, s)
  }
  // the same row from both sides
  {
    const t = await newTrip(2, [[anna, 'pending']])
    const [a, b] = await race('same row', ['they_said_yes'], mine(anna, t, 'confirmed'), theirs(t, anna, 'declined'))
    const s = await state(t)
    ok('same row: their own yes is never lost', a.ok && s[anna].s === 'confirmed' && s[anna].b === null, { a, b, s })
  }
  // their first "no" against the organiser writing "going" for somebody who had not answered: whichever lands second, the row ends as their own
  {
    const t = await newTrip(2, [[anna, 'pending']])
    const [a, b] = await race('no against going', ['they_said_no'], mine(anna, t, 'declined'), theirs(t, anna, 'confirmed'))
    const s = await state(t)
    ok('no against going: their own no stands', a.ok && s[anna].s === 'declined' && s[anna].b === null, { a, b, s })
    const again = await tx(conns[1], org, `select set_reply_for($1, $2, 'interested') s`, [t, anna])
    ok('no against going: and stays closed to the organiser', again.hint === 'they_said_no', again)
  }
  // an offer that ends while the organiser saves (the hourly job lapses it at the same moment)
  {
    const t = await newTrip(1, [[cat, 'confirmed']])
    await q(`insert into trip_participants(trip_id, user_id) values ($1, $2), ($1, $3)`, [t, anna, ben])
    await q(`update trip_participants set confirmation_status = 'waitlist' where trip_id = $1 and user_id in ($2, $3)`, [t, anna, ben])
    await q(`update trip_participants set waitlisted_at = now() - interval '2 days' where trip_id = $1 and user_id = $2`, [t, anna])
    await q(`update trip_participants set confirmation_status = 'declined' where trip_id = $1 and user_id = $2`, [t, cat])
    await q(`update trip_participants set waitlist_offer_expires_at = now() + interval '8 milliseconds' where trip_id = $1 and user_id = $2`, [t, ben])
    // ben's place in the queue is one the organiser wrote down (a person's own answer would not be written over at all)
    await q(`update trip_participants set reply_set_by = $2, reply_set_at = now() where trip_id = $1 and user_id = $3`, [t, org, ben])
    const [a, b] = await race('offer ends', [], theirs(t, ben, 'confirmed'), ['svc', `select lapse_expired_waitlist_offers($1) n`, [t]])
    const s = await state(t)
    ok('offer ends: both calls succeed', a.ok && b.ok, [a, b])
    ok('offer ends: never more than capacity', going(s) <= 1, s)
    ok('offer ends: going with the offer, or still waiting behind the first', a.row?.s === s[ben].s && (s[ben].s === 'confirmed' || s[ben].s === 'waitlist') && s[anna].s === 'waitlist', { a, s })
  }
}
ok('no deadlock', !seen.deadlock, seen)
console.log(`${REAL ? 'real Postgres' : 'PGlite (sequential smoke mode)'}: ${pass} passed, ${fail} failed`)
for (const c of new Set([...conns, admin])) await c.close?.()
process.exit(fail ? 1 : 0)
