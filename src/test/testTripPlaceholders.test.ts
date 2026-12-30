/** The repo holds made-up test-trip ids; scripts/with-test-trips.mjs puts the real ones in, from the environment, before a file is run by hand. */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'

const ROOT = resolve(__dirname, '../..')
const SCRIPT = join(ROOT, 'scripts/with-test-trips.mjs')
const env = { TEST_TRIP_ID: '00000000-0000-4000-8000-00000000000a', FINISHED_TRIP_ID: '00000000-0000-4000-8000-00000000000b' }
const load = () => import(pathToFileURL(SCRIPT).href)

it('fills both placeholders from the environment, and refuses to print a file with one left unfilled', async () => {
  const { PLACEHOLDERS, fill } = await load()
  const rehearsal = readFileSync(join(ROOT, 'supabase/rehearsal/20261223160000_money_lockdown_rehearsal.sql'), 'utf8')
  const filled: string = fill(rehearsal, env)
  for (const [name, placeholder] of Object.entries(PLACEHOLDERS as Record<string, string>)) {
    expect(rehearsal).toContain(placeholder)
    expect(filled).not.toContain(placeholder)
    expect(filled).toContain(env[name as keyof typeof env])
  }
  expect(() => fill(rehearsal, { TEST_TRIP_ID: env.TEST_TRIP_ID })).toThrow(/FINISHED_TRIP_ID/)
})

describe('the filled-in copy is written outside every repository only', () => {
  const temp = mkdtempSync(join(tmpdir(), 'with-test-trips-spec-'))
  const made: string[] = [temp]
  afterAll(() => made.forEach((p) => rmSync(p, { recursive: true, force: true })))
  const run = (...args: string[]) => spawnSync(process.execPath, [SCRIPT, 'supabase/rehearsal/20261223160000_money_lockdown_rehearsal.sql', ...args], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, ...env } })

  it('by default: a new file in the temp directory, for its owner only, whose path is all that is printed', () => {
    const r = run()
    expect(r.status).toBe(0)
    const file = r.stdout.trim()
    made.push(dirname(file))
    expect(realpathSync(file).startsWith(realpathSync(tmpdir()))).toBe(true)
    expect(statSync(file).mode & 0o777).toBe(0o600)
    expect(readFileSync(file, 'utf8')).toContain(env.TEST_TRIP_ID)
    expect(r.stdout).not.toContain(env.TEST_TRIP_ID)
  })

  it('refuses a path inside the repository, however it is spelled, and writes nothing', () => {
    const link = join(temp, 'link-to-repo')
    symlinkSync(ROOT, link)
    for (const out of ['filled.sql', 'supabase/rehearsal/filled.sql', join(ROOT, 'filled.sql'), join(link, 'supabase', 'filled.sql')]) {
      const r = run('--out', out)
      expect([out, r.status]).toEqual([out, 2])
      expect(r.stderr).toMatch(/inside a repository/)
      expect(existsSync(resolve(ROOT, out))).toBe(false)
    }
  })

  it('refuses another checkout, a temp directory inside one, and a file that is already there', async () => {
    const { writeOutside } = await load()
    const other = join(temp, 'other-checkout')
    mkdirSync(join(other, 'deep'), { recursive: true })
    writeFileSync(join(other, '.git'), 'gitdir: elsewhere\n')
    expect(() => writeOutside('x', join(other, 'deep', 'a.sql'))).toThrow(/inside a repository/)
    expect(() => writeOutside('x', undefined, join(other, 'deep'))).toThrow(/inside a repository/)
    const out = join(temp, 'chosen.sql')
    expect(run('--out', out).status).toBe(0)
    expect(statSync(out).mode & 0o777).toBe(0o600)
    expect(() => writeOutside('x', out)).toThrow(/EEXIST/)
    expect(readFileSync(out, 'utf8')).toContain(env.TEST_TRIP_ID)
  })

  it('never prints the filled-in text, so a redirect cannot put the ids anywhere', () => {
    const r = run('--stdout')
    expect(r.status).toBe(2)
    expect(r.stdout + r.stderr).not.toContain(env.TEST_TRIP_ID)
  })
})
