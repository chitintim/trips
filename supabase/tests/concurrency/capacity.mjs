// REAL two-connection test of the capacity rule (package W4-A): many people tapping "I'm in" for the last places in the same instant, and two organisers stepping down at once.
//
//   TEST_PG_URL=postgres://postgres:postgres@localhost:5432/postgres node supabase/tests/concurrency/capacity.mjs
//
// Needs a REAL Postgres 17 (CI: the postgres:17 service container of .github/workflows/db.yml). Without TEST_PG_URL it falls back to PGlite and runs the same scenarios SEQUENTIALLY (a smoke test of
// the scenario code and the end state only; it proves nothing about locks).
//
// What it builds: its own small schema (trips, users, trip_participants and the two guard functions it needs), then the REAL functions _capacity_check, enforce_capacity_limit and guard_last_organiser copied
// verbatim out of supabase/migrations/20261222140000_people_waitlist_invites.sql. Each scenario runs LOCS_ITER times (default 30); every transaction starts after a random offset and holds its locks a random
// moment before it commits. Asserted every time:
//   * no deadlock (SQLSTATE 40P01) and no lock timeout;
//   * capacity N and M > N people asking at once: exactly N confirmed, M - N on the waitlist, every waitlisted person with a queue time, no confirmed person with one;
//   * two organisers stepping down at once: exactly one of them succeeds (the other is refused with hint last_organiser) and the trip is never left without an organiser.
import { openConn } from './conn.mjs'
import { U } from '../lib/base.mjs'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ITER = +(process.env.LOCS_ITER ?? 30)
const here = path.dirname(fileURLToPath(import.meta.url))
const MIG = fs.readFileSync(path.join(here, '../../migrations/20261222140000_people_waitlist_invites.sql'), 'utf8')
const sleep = ms => new Promise(r => setTimeout(r, ms))
const rnd = (lo, hi) => lo + Math.floor(Math.random() * (hi - lo + 1))
let pass = 0, fail = 0
const ok = (label, cond, extra) => { if (cond) pass++; else { fail++; console.log('FAIL', label, extra !== undefined ? JSON.stringify(extra).slice(0, 600) : '') } }
const tally = { deadlocks: 0, refusals: {}, other: [] }

// text of one CREATE OR REPLACE FUNCTION public.<name>( ... ) up to its closing $$ (the migration's functions use plain $$ quoting)
const fnText = name => {
  const a = MIG.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`)
  if (a < 0) throw new Error(name + ' not found in the migration')
  const open = MIG.indexOf('AS $$', a) + 5
  return MIG.slice(a, MIG.indexOf('$$;', open) + 3)
}

const admin = await openConn()
if (!(await admin.query(`select to_regclass('public.cap_test_ready') t`)).rows[0].t) {
  await admin.exec(`
    DO $roles$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated; END IF;
    END $roles$;
    CREATE SCHEMA IF NOT EXISTS auth;
    CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''), (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'))::uuid $$;
    DO $t$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'participant_role') THEN CREATE TYPE participant_role AS ENUM ('organizer','participant'); END IF; END $t$;
    CREATE TABLE IF NOT EXISTS users (id uuid primary key, role text default 'member', full_name text, first_name text);
    CREATE TABLE IF NOT EXISTS trips (id uuid primary key default gen_random_uuid(), name text default 'trip', location text NOT NULL, created_by uuid, confirmation_enabled boolean default false);
    ALTER TABLE trips ADD COLUMN IF NOT EXISTS capacity_limit integer;
    CREATE TABLE IF NOT EXISTS trip_participants (trip_id uuid references trips(id) on delete cascade, user_id uuid, role participant_role default 'participant', active bool default true, confirmation_status text default 'pending', primary key(trip_id,user_id));
    ALTER TABLE trip_participants ADD COLUMN IF NOT EXISTS confirmation_note text, ADD COLUMN IF NOT EXISTS conditional_type text DEFAULT 'none', ADD COLUMN IF NOT EXISTS conditional_date date,
      ADD COLUMN IF NOT EXISTS conditional_user_ids uuid[], ADD COLUMN IF NOT EXISTS updated_at timestamptz DEFAULT now(), ADD COLUMN IF NOT EXISTS created_at timestamptz DEFAULT now(),
      ADD COLUMN IF NOT EXISTS confirmed_at timestamptz, ADD COLUMN IF NOT EXISTS waitlist_offer_expires_at timestamptz, ADD COLUMN IF NOT EXISTS waitlisted_at timestamptz, ADD COLUMN IF NOT EXISTS waitlist_offer_lapsed_at timestamptz;
    ALTER TABLE trip_participants ALTER COLUMN confirmation_status SET DEFAULT 'pending';
    GRANT ALL ON ALL TABLES IN SCHEMA public TO authenticated;
    GRANT USAGE ON SCHEMA public, auth TO authenticated;
    CREATE TABLE cap_test_ready (x int);
  `)
  await admin.exec(fnText('_capacity_check'))
  await admin.exec(fnText('enforce_capacity_limit'))
  await admin.exec(fnText('guard_last_organiser'))
  await admin.exec(`
    DROP TRIGGER IF EXISTS trigger_enforce_capacity ON trip_participants;
    CREATE TRIGGER trigger_enforce_capacity BEFORE INSERT OR UPDATE OF confirmation_status, active ON trip_participants FOR EACH ROW EXECUTE FUNCTION enforce_capacity_limit();
    DROP TRIGGER IF EXISTS guard_last_organiser ON trip_participants;
    CREATE TRIGGER guard_last_organiser BEFORE UPDATE OF role, active ON trip_participants FOR EACH ROW EXECUTE FUNCTION guard_last_organiser();
    CREATE OR REPLACE FUNCTION is_trip_organizer_stub() RETURNS void LANGUAGE sql AS $$ select 1 $$;
  `)
  console.log('built the capacity schema on', process.env.TEST_PG_URL ? 'real postgres' : 'pglite (sequential smoke mode)')
}
const q = (sql, p) => admin.query(sql, p).then(r => r.rows)
for (let i = 1; i <= 12; i++) await q(`insert into users(id,full_name) values ($1,$2) on conflict (id) do nothing`, [U(900 + i), 'cap ' + i])

let seq = 0
const newTrip = async (cap, people, organisers = 0) => {
  const id = (await q(`insert into trips(name,created_by,confirmation_enabled,capacity_limit,location) values ($1,$2,true,$3,'nowhere') returning id`, ['cap trip ' + (++seq), U(11), cap]))[0].id
  for (let i = 1; i <= people; i++) await q(`insert into trip_participants(trip_id,user_id,role,active,confirmation_status) values ($1,$2,$3,true,'pending')`, [id, U(900 + i), i <= organisers ? 'organizer' : 'participant'])
  return id
}

// one transaction on its own connection: sign in as a person, run, hold, commit
async function runTx(conn, who, work, holdMs) {
  try {
    await conn.query('BEGIN')
    await conn.exec("SET LOCAL lock_timeout = '8s'")
    await conn.exec("SET LOCAL statement_timeout = '30s'")
    await conn.query(`select set_config('request.jwt.claims',$1,true), set_config('request.jwt.claim.sub',$2,true), set_config('request.jwt.claim.role','authenticated',true)`, [JSON.stringify({ sub: U(who), role: 'authenticated' }), U(who)])
    await conn.exec('SET LOCAL ROLE authenticated')
    await work(conn)
    if (holdMs) await conn.query(`select pg_sleep($1)`, [holdMs / 1000])
    await conn.query('COMMIT')
    return { ok: true }
  } catch (e) {
    try { await conn.query('ROLLBACK') } catch { /* connection already aborted */ }
    return { ok: false, code: e.code, hint: e.hint, msg: e.message }
  }
}
const conns = []
for (let i = 0; i < 8; i++) conns.push(await openConn())
const exclusive = (conn, fn) => conn.exclusive(fn)
async function race(label, ops, allowed) {
  const res = await Promise.all(ops.map((op, i) => exclusive(conns[i], async () => { await sleep(rnd(0, 20)); return runTx(conns[i], op.who, op.work, rnd(0, 25)) })))
  res.forEach((r, i) => {
    if (r.ok) return
    if (r.code === '40P01') { tally.deadlocks++; tally.refusals['DEADLOCK ' + label] = (tally.refusals['DEADLOCK ' + label] ?? 0) + 1; return }
    const key = r.hint || r.code
    tally.refusals[key] = (tally.refusals[key] ?? 0) + 1
    if (!allowed.includes(r.hint) && !allowed.includes(r.code)) tally.other.push({ label: label + '/' + i, code: r.code, hint: r.hint, msg: (r.msg ?? '').slice(0, 160) })
  })
  return res
}

for (let it = 0; it < ITER; it++) {
  // M people ask for N places at once
  for (const [cap, people] of [[1, 6], [3, 8], [2, 2]]) {
    const trip = await newTrip(cap, people)
    await race(`ask ${people} for ${cap}`, Array.from({ length: people }, (_, i) => ({ who: 900 + i + 1, work: c => c.query(`update trip_participants set confirmation_status='confirmed' where trip_id=$1 and user_id=$2`, [trip, U(900 + i + 1)]) })), [])
    const r = (await q(`select count(*) filter (where confirmation_status='confirmed')::int c, count(*) filter (where confirmation_status='waitlist')::int w,
        count(*) filter (where confirmation_status='waitlist' and waitlisted_at is null)::int w_no_time, count(*) filter (where confirmation_status='confirmed' and waitlisted_at is not null)::int c_time from trip_participants where trip_id=$1`, [trip]))[0]
    ok(`${people} ask for ${cap}: exactly ${Math.min(cap, people)} confirmed`, r.c === Math.min(cap, people), r)
    ok(`${people} ask for ${cap}: the rest are on the waitlist`, r.w === Math.max(0, people - cap), r)
    ok(`${people} ask for ${cap}: every waitlisted person has a queue time and no confirmed person has one`, r.w_no_time === 0 && r.c_time === 0, r)
  }
  // two organisers step down at once: one of them must stay
  {
    const trip = await newTrip(null, 2, 2)
    const res = await race('step down', [900 + 1, 900 + 2].map(u => ({ who: u, work: c => c.query(`update trip_participants set role='participant' where trip_id=$1 and user_id=$2`, [trip, U(u)]) })), ['last_organiser'])
    const left = (await q(`select count(*)::int n from trip_participants where trip_id=$1 and role='organizer' and active`, [trip]))[0].n
    ok('two organisers stepping down at once: one stays', left === 1, { left, res: res.map(r => r.ok) })
  }
}
ok('no deadlock', tally.deadlocks === 0, tally)
ok('only the expected refusals', tally.other.length === 0, tally.other.slice(0, 5))
console.log('refusals', JSON.stringify(tally.refusals))
console.log(`\n${pass} passed, ${fail} failed`)
for (const c of conns) await c.close?.()
await admin.close?.()
process.exit(fail ? 1 : 0)
