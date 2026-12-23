import { describe, expect, it } from 'vitest'
import type { SectionWithOptions, OptionVote } from '../../../lib/queries/usePlanning'
import { datesUndecided, datesYouSaid } from './datesWords'

const option = (id: string, start: string, end: string) => ({ id, status: 'available', metadata: { date_range: { start, end } } })
const section = (over: Record<string, unknown> = {}) =>
  [{ id: 's', title: 'Trip dates', status: 'in_progress', vote_deadline: '2099-01-15T17:00:00Z', options: [option('a', '2027-01-24', '2027-01-31'), option('b', '2027-02-07', '2027-02-14')], ...over }] as unknown as SectionWithOptions[]
const votes = [{ option_id: 'a', user_id: 'me' }] as unknown as OptionVote[]
const trip = { start_date: '2027-01-24', end_date: '2027-01-31', chase_settings: {} }

describe('the dates question on Today', () => {
  it('says how many options and by when while it is pending', () => {
    expect(datesUndecided({ dates_pending: true, dates_section_id: 's' }, section(), 'Europe/London')?.line).toBe('2 options, answers by Thu 15 Jan')
    expect(datesUndecided({}, section(), 'Europe/London')).toBeNull()
  })

  it('reminds somebody who said the chosen dates work, and nobody else', () => {
    const closed = section({ status: 'completed' })
    expect(datesYouSaid(trip, closed, votes, 'me')).toBe('You said 24–31 Jan works for you.')
    expect(datesYouSaid(trip, closed, votes, 'other')).toBeNull()
    expect(datesYouSaid(trip, section(), votes, 'me')).toBeNull()
    expect(datesYouSaid({ ...trip, chase_settings: { dates_pending: true } }, closed, votes, 'me')).toBeNull()
    expect(datesYouSaid({ ...trip, start_date: '2027-02-07', end_date: '2027-02-14' }, closed, votes, 'me')).toBeNull()
  })
})
