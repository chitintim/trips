// THE OLD SITE'S OWN CONTRACT, ON THE NEW DATABASE (review 184/6). During a release the database changes first and the site later, so for a while the site that
// is already live makes its calls against the new database. This suite is the proof that they still work: the contract suite of that site, its own hooks,
// builders, cases and stand-in client, all taken from the commit it was built from (so nothing here drifts with new code), run against a database that holds
// THIS checkout's migrations.
//
//   live+creator     what live holds, plus 20261230090000 alone
//   round4           ... plus every later migration
//   money-lockdown   ... plus the money lockdown
//   both-lockdowns   ... plus both lockdowns (the contacts one first)
//
// Every migration newer than the live state is picked up by itself, so a new one that breaks a call the old site makes turns this red.
// Limit: it proves the calls that succeed. What the new rules refuse on purpose is in supabase/rehearsal/*_probe.sql.
// When a later release is live, move OLD_SITE, LIVE_STATE and TESTS to it.
//
// One variant only: OLD_SITE_VARIANT=round4 node supabase/tests/pglite/run.mjs oldsite
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { ROOT } from '../lib/base.mjs'
import { migrations, LIVE_NEWEST } from '../lib/liveDb.mjs'

const OLD_SITE = '43c61163d9fac53a773c4b820b4191df362333f6' // the site that is live before round 4
const LIVE_STATE = '20261224140000' // the newest migration live holds while that site is new (review 178); the two lockdowns are not applied
const TESTS = 241 // how many tests that commit's contract suite has

const die = why => { console.error(`FAIL old site: ${why}`); process.exit(1) }
const git = (...args) => spawnSync('git', ['-C', ROOT, ...args], { encoding: 'utf8', maxBuffer: 1 << 26 })
const have = () => git('cat-file', '-e', `${OLD_SITE}^{commit}`).status === 0
// CI checks out one commit only, so the old one is fetched by its id
if (!have()) {
  const f = git('fetch', '--no-tags', '--depth=1', 'origin', OLD_SITE)
  if (!have()) die(`the commit ${OLD_SITE} is not here and could not be fetched: ${f.stderr}`)
}

const pending = migrations().filter(f => f.slice(0, 14) > LIVE_NEWEST)
const lockdown = name => pending.find(f => f.includes(name)) ?? die(`no ${name} migration`)
const money = lockdown('money_lockdown'), contacts = lockdown('users_column_lockdown')
const plain = pending.filter(f => f !== money && f !== contacts)
const live = plain.filter(f => f.slice(0, 14) <= LIVE_STATE)
const creator = plain.find(f => f.startsWith('20261230090000')) ?? die('no 20261230090000 migration')
const round4 = plain.filter(f => f.slice(0, 14) > LIVE_STATE)
const VARIANTS = {
  'live+creator': [...live, creator],
  round4: [...live, ...round4],
  'money-lockdown': [...live, ...round4, money],
  'both-lockdowns': [...live, ...round4, contacts, money],
}
const only = process.env.OLD_SITE_VARIANT
if (only && !VARIANTS[only]) die(`unknown variant ${only}; one of ${Object.keys(VARIANTS).join(', ')}`)

// The old commit, unpacked outside the checkout (so that no other test run, lint or type check picks its files up), with this checkout's migrations over its own.
const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'trips-old-site-')))
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }))
const tar = path.join(dir, 'old.tar')
const archived = git('archive', '--format=tar', `--output=${tar}`, OLD_SITE, 'src', 'supabase', 'scripts', 'e2e/support', 'package.json', 'tsconfig.json', 'tsconfig.node.json')
if (archived.status !== 0) die(`git archive: ${archived.stderr}`)
if (spawnSync('tar', ['-xf', tar, '-C', dir]).status !== 0) die('could not unpack the old commit')
fs.rmSync(tar)
fs.rmSync(path.join(dir, 'supabase/migrations'), { recursive: true })
fs.cpSync(path.join(ROOT, 'supabase/migrations'), path.join(dir, 'supabase/migrations'), { recursive: true })
fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(dir, 'node_modules'), 'dir')

// The one change to the old suite: which migrations its database gets is said by this file, not by its own filter.
const world = path.join(dir, 'supabase/tests/contract/world.ts')
let text = fs.readFileSync(world, 'utf8')
const swap = (from, to) => { if (!text.includes(from)) die(`world.ts of the old commit no longer reads: ${from}`); text = text.replace(from, to) }
swap("(migrations() as string[]).filter((m) => m.slice(0, 14) > LIVE_NEWEST && !m.includes('users_column_lockdown'))", 'JSON.parse(process.env.OLD_SITE_MIGRATIONS!) as string[]')
swap("SET LOCAL money_lockdown.rehearsal = 'on';", "SET LOCAL money_lockdown.rehearsal = 'on'; SET LOCAL users_lockdown.owner_said_yes = 'on';")
fs.writeFileSync(world, text)

const run = (name, list) => new Promise(done => {
  const report = path.join(dir, `${name}.json`)
  const child = spawn(process.execPath, [path.join(ROOT, 'node_modules/vitest/vitest.mjs'), 'run', '--config', 'supabase/tests/contract/vitest.config.ts', '--reporter=default', '--reporter=json', `--outputFile.json=${report}`],
    { cwd: dir, env: { ...process.env, TZ: process.env.TZ ?? 'UTC', OLD_SITE_MIGRATIONS: JSON.stringify(list) } })
  let out = ''
  child.stdout.on('data', d => { out += d })
  child.stderr.on('data', d => { out += d })
  child.on('close', status => {
    let r = null
    try { r = JSON.parse(fs.readFileSync(report, 'utf8')) } catch { /* said below */ }
    const good = status === 0 && r?.numPassedTests === TESTS && r.numTotalTests === TESTS
    console.log(`old site on ${name} (${list.length} migrations): ${r ? `${r.numPassedTests}/${r.numTotalTests} passed` : 'no report'}${good ? '' : `, expected ${TESTS}/${TESTS}`}`)
    if (!good) console.log(`FAIL old site on ${name}\n${out.slice(-12000)}`)
    done(good)
  })
})

// two at a time: each run has its own database and its own workers
const queue = Object.entries(VARIANTS).filter(([name]) => !only || name === only)
let bad = 0
await Promise.all([0, 1].map(async () => { for (let next = queue.shift(); next; next = queue.shift()) if (!(await run(...next))) bad++ }))
process.exit(bad ? 1 : 0)
