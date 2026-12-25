// The phase2 suite on a REAL Postgres, with a result that cannot read as clean when nothing ran:
//   TEST_PG_URL=postgres://postgres:postgres@localhost:5432/postgres node supabase/tests/pglite/real.mjs
// It exits 1 when there is no server, when set-up or a part crashes (no counts exist then), and when any check fails. No check is exempt: none is known to
// need something a bare Postgres does not have (what Supabase provides is stubbed by lib/base.mjs and lib/liveDb.mjs).
// It creates and drops databases, so it takes a server on this machine only.
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { pgAdapter } from '../lib/pgAdapter.mjs'

// The fewest checks each suite run here may report: a suite that ran nothing, or stopped early and still printed a count, does not pass. Set a little
// under what it reports today (4990 for phase2 on PGlite); raise it as checks are added.
const MINIMUM = { phase2: 4800 }

const stop = why => { console.log(`\nphase2 on real Postgres: DID NOT RUN. ${why}`); process.exit(1) }
const url = process.env.TEST_PG_URL
if (!url) stop('TEST_PG_URL is not set.')
if (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname)) stop('TEST_PG_URL must point at a throwaway server on this machine (localhost).')
try {
  const db = await pgAdapter(url)
  console.log('server:', (await db.query('select version() v')).rows[0].v)
  await db.close()
} catch (e) {
  stop(`No connection to the server: ${e.message || e.code}`)
}

let out = ''
const run = spawn(process.execPath, [path.join(path.dirname(fileURLToPath(import.meta.url)), 'run.mjs'), 'phase2'], { env: process.env })
for (const [from, to] of [[run.stdout, process.stdout], [run.stderr, process.stderr]]) from.on('data', d => { out += d; to.write(d) })
const code = await new Promise(done => run.on('close', done))

const total = [...out.matchAll(/^(\d+) passed, (\d+) failed$/gm)].at(-1)
if (!total) stop(`It stopped before the end (exit ${code}), in set-up or part way through: see the error above. There are no counts.`)
const [passed, failed] = [+total[1], +total[2]]
console.log(`\n---- phase2 on real Postgres: ${passed} passed, ${failed} failed ----`)
const names = out.split('\n').filter(l => l.startsWith('FAIL '))
console.log(failed ? 'failing checks:\n' + names.join('\n') : `failing checks: none of ${passed}`)
const tooFew = passed + failed < MINIMUM.phase2
if (tooFew) console.log(`phase2 ran ${passed + failed} checks, fewer than the ${MINIMUM.phase2} it must: something did not run.`)
process.exit(code === 0 && !tooFew && failed === 0 ? 0 : 1)
