import { describe, it, expect } from 'vitest'
import { computeTripPermissions } from './useTripPermissions'

const base = { userId: 'u1', tripCreatedBy: 'someone', participantRole: 'participant' as const, isSiteAdmin: false }

describe('computeTripPermissions', () => {
  it('plain participant cannot manage', () => {
    expect(computeTripPermissions(base).canManageTrip).toBe(false)
  })
  it('active organiser can manage', () => {
    const p = computeTripPermissions({ ...base, participantRole: 'organizer' })
    expect(p.isTripOrganizer).toBe(true)
    expect(p.canManageTrip).toBe(true)
  })
  it('having made the trip grants nothing: stepped down or off the roster, the maker manages nothing', () => {
    for (const participantRole of ['participant', null] as const) {
      const p = computeTripPermissions({ ...base, participantRole, tripCreatedBy: 'u1' })
      expect(p.isTripCreator).toBe(true)
      expect(p.canManageTrip).toBe(false)
    }
  })
  it('site admin who is not on the trip can manage', () => {
    expect(computeTripPermissions({ ...base, participantRole: undefined, isSiteAdmin: true }).canManageTrip).toBe(true)
  })
  it('signed-out or unknown creator never manages', () => {
    expect(computeTripPermissions({ ...base, userId: undefined, tripCreatedBy: undefined, participantRole: null }).canManageTrip).toBe(false)
    expect(computeTripPermissions({ ...base, userId: undefined, tripCreatedBy: null, participantRole: null }).isTripCreator).toBe(false)
  })
})
