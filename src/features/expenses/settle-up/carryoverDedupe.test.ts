import { describe, it, expect } from 'vitest'
import { isEligibleCarryoverSourceTrip } from './carryoverDedupe'

describe('isEligibleCarryoverSourceTrip (cross-currency fold suppression)', () => {
  it('rejects a completed source trip whose base currency differs from the target trip (JPY source, GBP target)', () => {
    expect(isEligibleCarryoverSourceTrip({ status: 'trip_completed', base_currency: 'JPY' }, 'GBP')).toBe(false)
  })

  it('accepts a completed source trip in the same base currency', () => {
    expect(isEligibleCarryoverSourceTrip({ status: 'trip_completed', base_currency: 'GBP' }, 'GBP')).toBe(true)
  })

  it('rejects a same-currency trip that is not completed', () => {
    expect(isEligibleCarryoverSourceTrip({ status: 'trip_ongoing', base_currency: 'GBP' }, 'GBP')).toBe(false)
    expect(isEligibleCarryoverSourceTrip({ status: null, base_currency: 'GBP' }, 'GBP')).toBe(false)
  })
})
