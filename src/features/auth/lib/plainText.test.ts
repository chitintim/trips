import { describe, expect, it } from 'vitest'
import { invitationMessage, stripMarkdown } from './plainText'

describe('the organiser message on the invitation', () => {
  it.each([
    ['**Bring** __boots__ and *gloves*, _really_', 'Bring boots and gloves, really'],
    ['# Plan\n## Day 1\n> quoted', 'Plan\nDay 1\nquoted'],
    ['- one\n* two\n3. three', 'one\ntwo\nthree'],
    ['See [the map](https://example.test/a_b_c) now', 'See the map (https://example.test/a_b_c) now'],
    ['https://example.test/a_b_c and snake_case_name and 2 * 3 * 4', 'https://example.test/a_b_c and snake_case_name and 2 * 3 * 4'],
    ['`code` and ~~old~~\n\n---\n\nend', 'code and old\n\nend'],
  ])('%j', (raw, plain) => expect(stripMarkdown(raw)).toBe(plain))

  it('ends a message the preview cut with "…", and leaves a whole one alone', () => {
    expect(invitationMessage('a'.repeat(500))).toBe(`${'a'.repeat(500)}…`)
    expect(invitationMessage(`${'a'.repeat(498)}.`)).toBe(`${'a'.repeat(498)}…`)
    expect(invitationMessage('See you there.')).toBe('See you there.')
    expect(invitationMessage(null)).toBe('')
  })
})
