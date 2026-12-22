import { describe, expect, it } from 'vitest'
import { blockerSentences, deleteRefusal, nameMatches, type DeleteCheck } from './lifecycle'
import { lifecycleMenu } from '../components/TripLifecycle'
import { computeTripPermissions } from '../../../hooks/useTripPermissions'
import { selectLandingTrip } from '../../dashboard/lib/landing'
import { eligibleShareTrips } from '../../../pages/shareFlow'

const sam = { userId: 'sam', name: 'Sam', netBalanceMinor: 1200 }
const me = { userId: 'me', name: 'Me', netBalanceMinor: -1200 }

describe('what stands in the way of leaving', () => {
  it('names who is owed and how much', () => {
    expect(blockerSentences([{ code: 'balance', net_minor: -1200, currency: 'GBP' }], [sam, me], 'me')).toEqual(['You still owe Sam £12.00. Settle up first.'])
    expect(blockerSentences([{ code: 'balance', net_minor: 1200, currency: 'GBP' }], [sam, me], 'sam')).toEqual(['Me still owes you £12.00. Settle up first.'])
  })
  it('falls back to the amount alone while balances are not loaded', () => {
    expect(blockerSentences([{ code: 'balance', net_minor: -5, currency: 'JPY' }], null, 'me')[0]).toMatch(/^You still owe .*5\. Settle up first\.$/)
  })
  it('says the other things plainly', () => {
    const [a, b] = blockerSentences(
      [{ code: 'last_organiser' }, { code: 'open_payment', direction: 'receive', status: 'marked_paid', other_name: 'Alex', amount: '12.50', currency: 'GBP' }],
      null,
      'me',
    )
    expect(a).toMatch(/only organiser/)
    expect(b).toBe('Alex says they paid you £12.50. Confirm it first.')
  })
})

describe('delete rules in words', () => {
  const base: DeleteCheck = { can_delete: false, reason: 'has_money', override_available: false }
  it('offers archiving when there is money and other people', () => {
    expect(deleteRefusal(base)).toMatch(/Archive it instead/)
    expect(deleteRefusal({ ...base, reason: 'carried_balance' })).toMatch(/carried into another trip/)
    expect(deleteRefusal({ ...base, override_available: true })).toBeNull()
    expect(deleteRefusal({ ...base, can_delete: true, reason: null })).toBeNull()
  })
  it('needs the name', () => {
    expect(nameMatches(' ski week ', 'Ski Week')).toBe(true)
    expect(nameMatches('ski', 'Ski Week')).toBe(false)
    expect(nameMatches('', '')).toBe(false)
  })
})

describe('the trip menu', () => {
  const base = { archived: false, finished: false, hidden: false, role: 'participant' as const, isSiteAdmin: false, isCreator: false }
  const keys = (m: Parameters<typeof lifecycleMenu>[0]) => lifecycleMenu(m).map((e) => e.key)
  it('gives each person only their own entries', () => {
    expect(keys(base)).toEqual(['leave'])
    expect(keys({ ...base, finished: true })).toEqual(['hide', 'leave'])
    expect(keys({ ...base, role: 'organizer' })).toEqual(['archive', 'leave'])
    expect(keys({ ...base, role: 'organizer', isCreator: true })).toEqual(['archive', 'leave', 'delete'])
    expect(keys({ ...base, role: null, isSiteAdmin: true })).toEqual(['archive', 'delete'])
    expect(keys({ ...base, role: null })).toEqual([])
  })
  it('an archived trip is managed by nobody', () => {
    const input = { userId: 'u', tripCreatedBy: 'u', participantRole: 'organizer' as const, isSiteAdmin: true }
    expect(computeTripPermissions(input).canManageTrip).toBe(true)
    expect(computeTripPermissions({ ...input, archived: true }).canManageTrip).toBe(false)
  })
})

describe('archived and hidden trips elsewhere', () => {
  const trip = { id: 't', name: 'T', status: 'gathering_interest', start_date: '2099-01-01', end_date: '2099-01-02', is_public: false, created_by: 'u', is_member: true, time_zone: null }
  it('is never offered as the trip to jump into, nor to share into', () => {
    expect(selectLandingTrip([trip] as never[], 'u')).not.toBeNull()
    expect(selectLandingTrip([{ ...trip, archived_at: '2027-01-01' }] as never[], 'u')).toBeNull()
    expect(selectLandingTrip([{ ...trip, hidden: true }] as never[], 'u')).toBeNull()
    expect(eligibleShareTrips([trip])).toHaveLength(1)
    expect(eligibleShareTrips([{ ...trip, archived_at: '2027-01-01' }])).toHaveLength(0)
  })
})
