import { describe, expect, it } from 'vitest'
import { DATES_UNDECIDED, datesUndecided, parseDatesPending } from './tripDates'
import { parseDatesPending as fromToday } from '../features/today/lib/datePoll'
import { datesUndecided as fromDashboard } from '../features/dashboard/lib/datesUndecided'

describe('dates not decided yet', () => {
  it('says it in one phrase', () => expect(DATES_UNDECIDED).toBe('Dates not decided yet'))
  it('reads the flag from the trip', () => {
    expect(datesUndecided({ chase_settings: { dates_pending: true, dates_section_id: 's' } })).toBe(true)
    expect(parseDatesPending({ dates_pending: true, dates_section_id: 's' })).toEqual({ pending: true, sectionId: 's' })
    for (const raw of [null, undefined, [], 'x', { dates_pending: 'true' }]) expect(datesUndecided({ chase_settings: raw as never })).toBe(false)
    expect(datesUndecided({})).toBe(false)
  })
  it('is the one definition the older names use', () => {
    expect(fromToday).toBe(parseDatesPending)
    expect(fromDashboard).toBe(datesUndecided)
  })
})
