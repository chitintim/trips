// Runs a command with the calendar moved, to find tests that will fail on a later day (or at another time of day).
//   node tools/clock-shift/run.mjs <when> -- <command...>
//   <when>: +8d, +370d, -1d (days from now)  or  00:30, 12:31, 23:59 (today, UTC; the clock runs on from there)
//           or `sweep`: +1d +3d +8d +32d +370d -1d, then the three times of day in Pacific/Kiritimati and America/Los_Angeles; a summary at the end.
// Examples:  node tools/clock-shift/run.mjs +32d -- npx vitest run          TZ=Pacific/Kiritimati node tools/clock-shift/run.mjs 23:59 -- npx vitest run
//            node tools/clock-shift/run.mjs +8d -- deno test --no-lock --allow-read --node-modules-dir=none supabase/functions
//            node tools/clock-shift/run.mjs +8d -- npm run test:db           node tools/clock-shift/run.mjs +8d -- npx playwright test -c playwright.browser.config.ts
// Node processes (and their children) load shift.cjs through NODE_OPTIONS; `deno test`/`deno run` get it as --preload; the browser tests move the
// page's clock by the same amount (e2e/support/test.ts). Nothing to install.
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const [when, dashes, command, ...args] = process.argv.slice(2)
if (when === 'sweep' && dashes === '--' && command) {
  const zones = ['Pacific/Kiritimati', 'America/Los_Angeles']
  const runs = [...['+1d', '+3d', '+8d', '+32d', '+370d', '-1d'].map((w) => [w, process.env.TZ]), ...zones.flatMap((tz) => ['00:30', '12:31', '23:59'].map((w) => [w, tz]))]
  const results = runs.map(([w, tz]) => {
    const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url), w, '--', command, ...args], { stdio: 'inherit', env: tz ? { ...process.env, TZ: tz } : process.env })
    return `${r.status === 0 ? 'passed' : 'FAILED'}  ${w}  TZ=${tz ?? 'machine'}`
  })
  console.log(`[clock-shift] sweep\n${results.join('\n')}`)
  process.exit(results.some((r) => r.startsWith('FAILED')) ? 1 : 0)
}
const days = /^([+-]\d+)d$/.exec(when ?? '')
const time = /^(\d\d):(\d\d)$/.exec(when ?? '')
if ((!days && !time) || dashes !== '--' || !command) {
  console.error('usage: node tools/clock-shift/run.mjs <+Nd | -Nd | HH:MM | sweep> -- <command...>')
  process.exit(2)
}
const shift = days ? Number(days[1]) * 86_400_000 : new Date().setUTCHours(Number(time[1]), Number(time[2]), 0, 0) - Date.now()
const preload = path.join(path.dirname(fileURLToPath(import.meta.url)), 'shift.cjs')
const env = { ...process.env, CLOCK_SHIFT_MS: String(shift), NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ''} --require ${JSON.stringify(preload)}`.trim() }
let temp = null
if (path.basename(command) === 'deno') {
  temp = fs.mkdtempSync(path.join(os.tmpdir(), 'clock-shift-'))
  const file = path.join(temp, 'preload.js')
  fs.writeFileSync(file, `globalThis.__CLOCK_SHIFT_MS = ${shift};\n${fs.readFileSync(preload, 'utf8')}`)
  args.splice(1, 0, '--preload', file)
}
console.log(`[clock-shift] ${when}: the tests see ${new Date(Date.now() + shift).toISOString()} (TZ=${process.env.TZ ?? 'machine'})`)
const result = spawnSync(command, args, { stdio: 'inherit', env })
if (temp) fs.rmSync(temp, { recursive: true, force: true })
process.exit(result.status ?? 1)
