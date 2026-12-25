/** A caught error's own words are not words for people (wording review 164, M15). */
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { describeWriteError } from '../writeRefusals'
import { friendlyMessage, FALLBACK_MESSAGE } from './friendlyError'

describe('a short word from a server is never the message', () => {
  it.each(['refused', 'internal error', 'not allowed', 'bad request', 'toMinorUnits: amount must be finite'])('%s', (word) => {
    expect(friendlyMessage(new Error(word))).not.toContain(word)
    expect(describeWriteError(new Error(word))).not.toContain(word)
  })
  it('keeps a sentence written for a person', () => {
    expect(friendlyMessage(new Error('That invitation has been used.'))).toBe('That invitation has been used.')
    expect(describeWriteError(new Error('A trip needs at least one organiser.'))).toBe('A trip needs at least one organiser.')
    expect(friendlyMessage(new Error('refused'))).toBe(FALLBACK_MESSAGE)
  })
})

describe('check-copy stops a caught message reaching the screen', () => {
  const run = (code: string) => {
    const dir = mkdtempSync(join(tmpdir(), 'raw-'))
    writeFileSync(join(dir, 'Bad.tsx'), code)
    try {
      execFileSync('node', ['scripts/check-copy.mjs', '--strict', dir], { stdio: 'pipe' })
      return ''
    } catch (err) {
      return String((err as { stdout: Buffer }).stdout)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }
  it.each([
    "showToast({ type: 'error', message: 'x', description: (err as Error).message })",
    'setError(err instanceof Error ? err.message : undefined)',
    'const C = () => <p>{(preview.error as Error).message}</p>',
    "const why = (err as Error).message\nshowToast({ type: 'error', message: why })",
  ])('%s', (code) => expect(run(code)).toContain('friendlyMessage'))
  it.each(["if (err.message === 'x') setError('Couldn’t do that.')", 'setError(friendlyMessage(err))', 'setNotice(err.message) // raw-error-ok: our own sentence'])('allows %s', (code) => expect(run(code)).toBe(''))
})
