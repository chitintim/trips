import { afterEach, describe, expect, it, vi } from 'vitest'
import { expenseDay } from './expenseDay'
import { todayLocal } from './time/tripToday'

afterEach(() => vi.unstubAllEnvs())

describe('expenseDay: the date on the trip\'s calendar, not the phone\'s', () => {
  // 20:00 on 9 Jan in Los Angeles is 13:00 on 10 Jan in Tokyo and 04:00 on 10 Jan in London
  const now = new Date('2027-01-10T04:00:00Z')
  it('a phone in Los Angeles, a trip in Tokyo', () => {
    vi.stubEnv('TZ', 'America/Los_Angeles')
    expect(todayLocal(now)).toBe('2027-01-09')
    expect(expenseDay({ time_zone: 'Asia/Tokyo' }, now)).toBe('2027-01-10')
  })
  it('a trip with no zone uses the app\'s home zone', () => {
    vi.stubEnv('TZ', 'America/Los_Angeles')
    expect(expenseDay({ time_zone: null }, now)).toBe('2027-01-10')
    expect(expenseDay({}, new Date('2027-07-09T23:30:00Z'))).toBe('2027-07-10')
  })
})
