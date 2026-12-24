import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'

// The script runs on folders inside the repository, so the sample lives in a scratch one that is removed again.
const root = path.resolve(__dirname, '../..')
const dir = fs.mkdtempSync(path.join(root, 'src/zz-copy-'))
fs.writeFileSync(path.join(dir, 'a.ts'), `export const a = 'You are 3 days late'\nexport const b = 'Claim your spot'\nexport const claimedBy = a\n`)
const run = (...args: string[]) => execFileSync('node', ['scripts/check-copy.mjs', ...args, path.relative(root, dir)], { cwd: root, encoding: 'utf8' })

afterAll(() => fs.rmSync(dir, { recursive: true, force: true }))

describe('wording check, --next (review 141, 9.3)', () => {
  it('finds the retired words people would read, and only with --next', () => {
    expect(run()).toContain('0 wording warning(s)')
    const out = run('--next')
    expect(out).toContain('3 wording warning(s)')
    expect(out).toContain('Was due 5 Jan')
    expect(out).toContain('pick / picked')
    expect(out).toContain('use: place')
  })
})
