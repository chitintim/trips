import { describe, expect, it } from 'vitest'
import { UNPLACED_LINE, codeSeenLine, codesRowLine } from './codesWords'

const pending = { start_date: '2027-01-24', confirmation_enabled: true, chase_settings: { dates_pending: true } }

describe('codes words while the dates are not decided (T42)', () => {
  it('names no date, whatever the placeholder says', () => {
    for (const today of ['2027-01-01', '2027-01-20']) {
      expect(codesRowLine(pending, today)).toBe('People who are going see them from a week before the trip')
      expect(codeSeenLine(pending, today)).toBe('People who are going see this from a week before the trip. It is never put in an email.')
    }
  })

  it('T54: somebody down as coming without a place', () => {
    expect(UNPLACED_LINE).toBe("You're down as coming, and an organiser still needs to give you a place. Once they have, door codes, tickets and how to pay people show here.")
  })
})
