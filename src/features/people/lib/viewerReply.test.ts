import { describe, expect, it } from 'vitest'
import { viewerReply, type ViewerReply } from './viewerReply'
import { buildYourCost } from '../../../lib/cost/yourCost'
import { buildYourCostView } from '../../today/lib/yourCostView'

const NOW = new Date('2027-01-10T12:00:00Z')
const trip = (capacity_limit: number | null) => ({
  confirmation_enabled: true,
  confirmation_deadline: null,
  capacity_limit,
  time_zone: 'Europe/London',
  status: 'booking_details' as const,
  start_date: '2027-03-01',
  end_date: '2027-03-08',
})

const NOT_GOING = "You're not going on this trip"
const PRICES = 'Prices appear here as the group decides things.'
const OWN = `${PRICES} Your own share will show up once accommodation has a price.`

const STATES: Array<[string, string | null, boolean, ViewerReply, string, string]> = [
  // name, stored status, active, reply, title, body
  ['no stored status', null, true, 'no_reply', 'Nothing is priced yet', PRICES],
  ['not replied', 'pending', true, 'no_reply', 'Nothing is priced yet', PRICES],
  ['not sure', 'interested', true, 'maybe', 'Nothing is priced yet', `You're down as not sure. ${PRICES}`],
  ['conditional', 'conditional', true, 'maybe', 'Nothing is priced yet', `You're down as not sure. ${PRICES}`],
  ['waitlist', 'waitlist', true, 'waitlist', 'Nothing is priced yet', `You're on the waitlist. ${PRICES}`],
  ['coming', 'confirmed', true, 'coming', 'Nothing is priced yet', OWN],
  ['declined', 'declined', true, 'out', NOT_GOING, 'There is no cost to estimate for you.'],
  ['cancelled', 'cancelled', true, 'out', NOT_GOING, 'There is no cost to estimate for you.'],
  ['removed', 'confirmed', false, 'out', NOT_GOING, 'There is no cost to estimate for you.'],
]

describe.each([
  ['trip not full', 8],
  ['trip full', 1],
])('what Your cost says about going, %s', (_label, capacity) => {
  it.each(STATES)('%s', (_name, status, active, reply, title, body) => {
    // Somebody else is confirmed, which is what used to make everyone else "not going".
    const people = [
      { user_id: 'other', active: true, confirmation_status: 'confirmed' },
      { user_id: 'me', active, confirmation_status: status },
    ]
    const got = viewerReply(trip(capacity), people, 'me', NOW)
    expect(got).toBe(reply)
    const model = buildYourCost({
      trip: { start_date: '2027-03-01', end_date: '2027-03-08', status: 'booking_details', base_currency: 'GBP' },
      userId: 'me',
      headcount: { count: 1, isEstimate: false },
      sections: [],
      votes: [],
      events: [],
      bookings: [],
      expenses: [],
      viewerReply: got,
    })
    expect(buildYourCostView(model).empty).toEqual({ title, body })
  })
})

describe('viewerReply', () => {
  it('says nothing when reply tracking is off or the viewer is not on the trip', () => {
    const people = [{ user_id: 'me', active: true, confirmation_status: 'declined' }]
    expect(viewerReply({ ...trip(null), confirmation_enabled: false }, people, 'me', NOW)).toBeNull()
    expect(viewerReply(trip(null), people, 'admin-looking-in', NOW)).toBeNull()
  })
})
