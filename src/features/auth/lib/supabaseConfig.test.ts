import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const config = readFileSync(resolve(__dirname, '../../../../supabase/config.toml'), 'utf8')

/** The lines of one [table] of the file. */
function section(name: string): string[] {
  const lines = config.split('\n')
  const start = lines.indexOf(`[${name}]`)
  const end = lines.findIndex((l, i) => i > start && l.startsWith('['))
  return start < 0 ? [] : lines.slice(start + 1, end < 0 ? undefined : end)
}

describe('supabase/config.toml, which `supabase config push` would put on the live project', () => {
  it('keeps open sign-up off: people join by invitation', () => {
    expect(section('auth')).toContain('enable_signup = false')
  })
  it('keeps the email provider on: this one switches off every sign-in by email, not only sign-up', () => {
    // The CLI sends [auth.email] enable_signup as external_email_enabled.
    expect(section('auth.email')).toContain('enable_signup = true')
  })
})
