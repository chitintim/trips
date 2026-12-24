import { describe, expect, it } from 'vitest'
import { friendlyError } from './friendlyError'

describe('refusals about receipt items say "pick", never "claim" (GLOSSARY: Money)', () => {
  it.each([
    ['claims_closed', 'Picking on this receipt has closed.', 'Ask whoever added it to reopen it.'],
    ['unclaimed_receipts', 'Some receipts still have items nobody has picked.', 'Finish picking them first.'],
    ['overclaimed_receipts', 'Some receipt items are picked more than once.', 'Sort those out first.'],
  ])('%s', (hint, title, next) => {
    expect(friendlyError({ message: 'refused', hint })).toMatchObject({ title, next })
  })
})
