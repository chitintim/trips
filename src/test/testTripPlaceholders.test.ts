/** The repo holds made-up test-trip ids; scripts/with-test-trips.mjs puts the real ones in, from the environment, before a file is run by hand. */
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, it } from 'vitest'

const ROOT = resolve(__dirname, '../..')

it('fills both placeholders from the environment, and refuses to print a file with one left unfilled', async () => {
  const { PLACEHOLDERS, fill } = await import(pathToFileURL(join(ROOT, 'scripts/with-test-trips.mjs')).href)
  const rehearsal = readFileSync(join(ROOT, 'supabase/rehearsal/20261223160000_money_lockdown_rehearsal.sql'), 'utf8')
  const env = { TEST_TRIP_ID: '00000000-0000-4000-8000-00000000000a', FINISHED_TRIP_ID: '00000000-0000-4000-8000-00000000000b' }
  const filled: string = fill(rehearsal, env)
  for (const [name, placeholder] of Object.entries(PLACEHOLDERS as Record<string, string>)) {
    expect(rehearsal).toContain(placeholder)
    expect(filled).not.toContain(placeholder)
    expect(filled).toContain(env[name as keyof typeof env])
  }
  expect(() => fill(rehearsal, { TEST_TRIP_ID: env.TEST_TRIP_ID })).toThrow(/FINISHED_TRIP_ID/)
})
