// Two people answering at the same moment while the daily job looks at the question, near the number of answers it needs (20261230130000), on a LIVE-SHAPED database.
//
//   TEST_PG_URL=postgres://postgres:postgres@localhost:5432/postgres node supabase/tests/concurrency/quorum.mjs
//
// Needs a REAL Postgres 17 (CI: .github/workflows/db.yml); it creates (and first drops) its own database "quorum_race". Without TEST_PG_URL it runs the same scenarios one after the
// other on PGlite in a random order: a smoke test of the scenario code and end states only, which proves nothing about concurrency. Asserted every time: the job never decides with
// fewer answers than it needs or for an option that was not ahead, two jobs decide once, and no deadlock.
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

let admin, conns
const later = migrations().filter(f => f.slice(0, 14) > LIVE_NEWEST && !f.includes('lockdown'))
const applyLater = async db => { for (const f of later) { await db.exec(`BEGIN;\n${HOTFIX_AT}${fs.readFileSync(path.join(ROOT, 'supabase/migrations', f), 'utf8')}\n;COMMIT;`); await db.exec('RESET ROLE; SET search_path = public, extensions') } }
if (REAL) {
  const root = await pgAdapter(process.env.TEST_PG_URL)
  await root.exec('DROP DATABASE IF EXISTS quorum_race WITH (FORCE)')
  await root.exec('CREATE DATABASE quorum_race')
  await root.close()
  const url = new URL(process.env.TEST_PG_URL)
  url.pathname = '/quorum_race'
  admin = await pgAdapter(url.href)
  const built = await buildLiveDb({ target: admin })
  ok('the live-shaped database builds', built.problems.length === 0, built.problems.slice(0, 5))
  await applyLater(admin)
  await admin.exec('ALTER DATABASE quorum_race SET search_path = public, extensions')
  conns = [await pgAdapter(url.href), await pgAdapter(url.href), await pgAdapter(url.href)]
} else {
  const built = await buildLiveDb()
  ok('the live-shaped database builds', built.problems.length === 0, built.problems.slice(0, 5))
  admin = built.db
  await applyLater(admin)
  conns = [admin, admin, admin]
}

const q = (sql, p) => admin.query(sql, p).then(r => r.rows)
const PEOPLE = []
for (let n = 1; n <= 4; n++) {
  const id = U(4000 + n)
  await q(`insert into auth.users(id, email) values ($1, $2)`, [id, `quorum-${n}@invalid.example`])
  PEOPLE.push(id)
}

// one transaction on its own connection, as a signed-in person ('svc' = the service role)
async function tx(conn, who, sql, params) {
  try {
    await conn.query('BEGIN')
    await conn.exec("SET LOCAL lock_timeout = '8s'; SET LOCAL statement_timeout = '30s'")
    const claims = who === 'svc' ? { role: 'service_role' } : { sub: who, role: 'authenticated' }
    await conn.query(`select set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true), set_config('request.jwt.claim.role', $3, true)`, [JSON.stringify(claims), claims.sub ?? '', claims.role])
    await conn.exec(`SET LOCAL ROLE ${claims.role}`)
    const r = await conn.query(sql, params)
    if (REAL) await conn.query(`select pg_sleep($1)`, [rnd(0, 20) / 1000])
    await conn.query('COMMIT')
    return { ok: true, row: r.rows[0] }
  } catch (e) {
    try { await conn.query('ROLLBACK') } catch { /* already aborted */ }
    return { ok: false, code: e.code, hint: e.hint, msg: e.message }
  }
}

// all the calls at once (in PGlite: one after another, in a random order); results in the order given
async function together(calls) {
  const run = async i => { if (REAL) await sleep(rnd(0, 15)); return tx(conns[i], ...calls[i]) }
  if (REAL) return Promise.all(calls.map((_, i) => run(i)))
  const res = []
  for (const i of calls.map((_, i) => i).sort(() => Math.random() - 0.5)) res[i] = await run(i)
  return res
}

// four people asked (so two answers are needed), an answer-by time that has just passed
let seq = 0
async function question() {
  const t = `10000000-0000-0000-0000-0000040${String(++seq).padStart(5, '0')}`
  await q(`insert into public.trips(id, name, location, created_by, start_date, end_date, chase_settings) values ($1, 'race', 'x', $2, current_date + 30, current_date + 33, '{"enabled": true, "auto_decide": true}')`, [t, PEOPLE[0]])
  for (const p of PEOPLE) await q(`insert into public.trip_participants(trip_id, user_id, role) values ($1, $2, 'participant') on conflict (trip_id, user_id) do nothing`, [t, p])
  const s = crypto.randomUUID(), x = crypto.randomUUID(), y = crypto.randomUUID()
  await q(`insert into public.planning_sections(id, trip_id, section_type, title, voting_method, vote_deadline) values ($1, $2, 'accommodation', 'Where', 'single', now())`, [s, t])
  await q(`insert into public.options(id, section_id, title) values ($1, $3, 'X'), ($2, $3, 'Y')`, [x, y, s])
  return { s, x, y }
}

const vote = (who, option) => [PEOPLE[who], `insert into public.option_votes(option_id, user_id) values ($1, $2)`, [option, PEOPLE[who]]]
const noPreference = (who, section) => [PEOPLE[who], `insert into public.question_passes(section_id, user_id, kind) values ($1, $2, 'no_preference')`, [section, PEOPLE[who]]]
const job = s => ['svc', `select public.auto_decide_question($1) j`, [s]]
const jobNow = async s => (await tx(conns[0], ...job(s))).row.j
const decisions = async s => (await q(`select count(*)::int n from public.activity_feed where verb = 'poll_closed' and entity ->> 'id' = $1`, [s]))[0].n

const seen = {}
const note = (label, j) => { const k = `${label}: ${j.decided ? 'decided' : j.skipped ?? 'tied'}`; seen[k] = (seen[k] ?? 0) + 1 }
for (let i = 0; i < ITER; i++) {
  { // two votes for the same place while the job runs: it decides on both or on neither
    const { s, x } = await question()
    const [a, b, j] = await together([vote(0, x), vote(1, x), job(s)])
    ok('two votes: both are stored and the job answers', a.ok && b.ok && j.ok, [a, b, j])
    const r = j.row.j
    note('two votes', r)
    ok('two votes: decided only with both', r.decided ? r.answers === 2 && r.option_id === x : ['no_answers', 'not_enough_answers'].includes(r.skipped), r)
    if (!r.decided) ok('two votes: the next run decides', (await jobNow(s)).decided === true)
    ok('two votes: decided once', (await decisions(s)) === 1)
  }
  { // one vote already there, two "No preference" at once
    const { s, x } = await question()
    await tx(conns[0], ...vote(0, x))
    const [a, b, j] = await together([noPreference(1, s), noPreference(2, s), job(s)])
    // a pass that arrives after the job has closed the question is refused, and only then
    const refused = [a, b].filter(x => !x.ok)
    ok('no preference: the job answers, and a pass is refused only by a question already closed', j.ok && refused.every(x => x.hint === 'voting_closed') && refused.length <= (j.row?.j.decided ? 1 : 0), [a, b, j])
    const r = j.row.j
    note('no preference', r)
    ok('no preference: never below two answers', r.decided ? r.answers >= 2 && r.option_id === x : r.skipped === 'not_enough_answers' && r.answered === 1 && r.needed === 2, r)
  }
  { // one for X already there, two for Y at once: X is never decided
    const { s, x, y } = await question()
    await tx(conns[0], ...vote(0, x))
    const [a, b, j] = await together([vote(1, y), vote(2, y), job(s)])
    ok('overtaking: stored, and the job answers', a.ok && b.ok && j.ok, [a, b, j])
    const r = j.row.j
    note('overtaking', r)
    ok('overtaking: the job sees one moment only', r.decided ? r.option_id === y && r.answers === 3 : r.tied === true || (r.skipped === 'not_enough_answers' && r.answered === 1), r)
  }
  { // two runs of the job at once
    const { s, x } = await question()
    await tx(conns[0], ...vote(0, x))
    await tx(conns[0], ...vote(1, x))
    const res = await together([job(s), job(s)])
    ok('two jobs: both answer', res.every(r => r.ok), res)
    ok('two jobs: one decides, the other finds it decided', res.filter(r => r.row?.j.decided).length === 1 && res.some(r => r.row?.j.skipped === 'already_decided'), res.map(r => r.row?.j))
    ok('two jobs: decided once', (await decisions(s)) === 1)
  }
}
for (const c of new Set(conns)) await c.close?.()
if (REAL) await admin.close()
console.log(`${REAL ? 'real Postgres' : 'PGlite, one after another (smoke only)'}: ${ITER} rounds; job outcomes ${JSON.stringify(seen)}`)
console.log(`${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
