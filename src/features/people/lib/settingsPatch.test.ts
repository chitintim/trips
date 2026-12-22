import { describe, it, expect } from 'vitest'
import { confirmationSettingsPatch, waitlistOnTrackingOffQuestion } from './settingsPatch'

const base = { confirmationEnabled: true, confirmationMessage: ' Hello ', fullCostLink: ' https://x.example ', capacityLimit: '8', confirmationDeadlineIso: '2027-03-01T00:00:00.000Z', roughCost: 500, currency: 'EUR' }

describe('confirmationSettingsPatch', () => {
  it('writes everything while tracking is on', () => {
    expect(confirmationSettingsPatch(base)).toEqual({
      confirmation_enabled: true,
      confirmation_message: 'Hello',
      estimated_accommodation_cost: 500,
      accommodation_cost_currency: 'EUR',
      full_cost_link: 'https://x.example',
      capacity_limit: 8,
      confirmation_deadline: '2027-03-01T00:00:00.000Z',
    })
  })
  it('switching tracking off keeps capacity, deadline, message and link (it only flips the switch and the rough cost)', () => {
    const patch = confirmationSettingsPatch({ ...base, confirmationEnabled: false })
    expect(Object.keys(patch).sort()).toEqual(['accommodation_cost_currency', 'confirmation_enabled', 'estimated_accommodation_cost'])
    expect(patch.confirmation_enabled).toBe(false)
  })
  it('clears an empty capacity or link while tracking stays on', () => {
    const patch = confirmationSettingsPatch({ ...base, capacityLimit: '', fullCostLink: '  ' })
    expect(patch.capacity_limit).toBeNull()
    expect(patch.full_cost_link).toBeNull()
  })
})

describe('waitlistOnTrackingOffQuestion', () => {
  it('asks only when someone is waiting', () => {
    expect(waitlistOnTrackingOffQuestion(0)).toBeNull()
    expect(waitlistOnTrackingOffQuestion(1)).toBe('Move 1 person on the waitlist to "No reply yet"?')
    expect(waitlistOnTrackingOffQuestion(3)).toBe('Move 3 people on the waitlist to "No reply yet"?')
  })
})

describe('the confirmation message is optional', () => {
  it('an emptied message is cleared on the trip', () => {
    expect(confirmationSettingsPatch({ ...base, confirmationMessage: '  ' }).confirmation_message).toBeNull()
  })
})
