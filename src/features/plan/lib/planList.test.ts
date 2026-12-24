/**
 * The Plan screen and the assistant's get_plan must list the same things. The screen: composePlanItems -> withoutOutTravel -> selectDaysItems ->
 * groupPlanItemsByDate. The tool: planDays. Both are run here on one fixture.
 */
import { describe, expect, it } from 'vitest'
import { composePlanItems, groupPlanItemsByDate } from './planItems'
import { selectDaysItems } from './questionsModel'
import { outUserIds, withoutOutTravel } from './travelGrouping'
import { deriveMilestones, planDays, shownEventCategory } from './planList'
import { inScopeVotes } from '../../decisions/lib/autoDecide'

const event = (id: string, title: string, date: string, time: string | null, extra: Record<string, unknown> = {}) => ({
  id, trip_id: 't', title, event_date: date, start_time: time, end_time: null, all_day: false, category: 'activity', metadata: null, participant_ids: null, source_option_id: null, place_id: null, description: null, ...extra,
})
const option = (id: string, title: string, extra: Record<string, unknown> = {}) => ({ id, title, status: 'available', metadata: null, order_index: 0, created_at: '2026-01-01', selections: [], place_id: null, description: null, price: null, currency: 'GBP', price_type: null, ...extra })
const section = (id: string, status: string, options: ReturnType<typeof option>[]) => ({ id, title: id, status, metadata: null, voting_method: 'single', section_type: 'other', description: null, options, vote_deadline: null, hide_votes_until_close: false, quorum: null })

const participants = [
  { user_id: 'a', active: true, confirmation_status: 'confirmed' },
  { user_id: 'b', active: true, confirmation_status: 'declined' },
  { user_id: 'gone', active: false, confirmation_status: 'confirmed' },
]
const travel = { travel_details: true, direction: 'arrival' }
const events = [
  event('walk', 'Walk', '2026-12-11', '10:00:00'),
  event('lunch', 'Lunch', '2026-12-11', '09:00'),
  event('a-arrives', 'A arrives', '2026-12-10', '14:00:00', { metadata: travel, participant_ids: ['a'] }),
  event('b-arrives', 'B arrives', '2026-12-10', '14:00:00', { metadata: travel, participant_ids: ['b'] }),
  event('gone-arrives', 'Gone arrives', '2026-12-10', '14:00:00', { metadata: travel, participant_ids: ['gone'] }),
  event('dinner', 'Dinner', '2026-12-12', '19:00:00', { source_option_id: 'o-sched' }),
]
const sections = [
  section('open', 'in_progress', [option('o-open', 'Still asking', { metadata: { proposed_date: '2026-12-11' } })]),
  section('won', 'completed', [option('o-win', 'Winner, no day'), option('o-lose', 'Loser')]),
  section('sched', 'completed', [option('o-sched', 'On the plan already')]),
  section('booked', 'not_started', [option('o-booked', 'Booked with a day', { status: 'booked', metadata: { proposed_date: '2026-12-12' } }), option('o-cancel', 'Cancelled', { status: 'cancelled' })]),
]
const votes = [{ id: 'v', option_id: 'o-win', user_id: 'a', rank: null }]
const bookings = [{ id: 'bk', status: 'confirmed', title: 'Cabin', vendor: null, option_id: null, timeline_event_id: 'walk', booking_date: '2026-12-10', created_at: '2026-01-01' }]

describe('the Plan screen and get_plan list the same things', () => {
  const eventsById = new Map(events.map((e) => [e.id, e]))
  const { items } = composePlanItems({ events, sections, votes, bookings, confirmedCount: 1, participants } as never)
  const decided = new Set(sections.filter((s) => s.status === 'completed').map((s) => s.id))
  const screen = selectDaysItems(withoutOutTravel(items, eventsById as never, outUserIds(participants)), decided)
  const screenDays = [...groupPlanItemsByDate(screen.scheduled)].sort(([a], [b]) => a.localeCompare(b)).flatMap(([, list]) => list)
  const active = participants.filter((p) => p.active)
  const tool = planDays({ events, sections, votes, countedVotes: inScopeVotes(votes, active), bookings, participants } as never)
  const shape = (l: ReadonlyArray<{ id: string; stage: string; date: string | null }>) => l.map((i) => [i.id, i.stage, i.date])

  it('on the days', () => {
    expect(shape(tool.scheduled)).toEqual(shape(screenDays))
    expect(tool.scheduled.map((i) => i.id)).toEqual(['a-arrives', 'lunch', 'walk', 'o-booked', 'dinner'])
  })
  it('and in "Not scheduled yet"', () => {
    expect(shape(tool.notScheduled)).toEqual(shape(screen.notScheduled))
    expect(tool.notScheduled.map((i) => i.id)).toEqual(['o-win'])
  })
})

describe('a train typed into the "Flight or train" box is not shown as a flight', () => {
  const travelEvent = (title: string) => ({ title, category: 'flight', metadata: { travel_details: true } })
  it('goes by the title, for travel journeys only', () => {
    expect(shownEventCategory(travelEvent('Shinkansen to Nagano'))).toBe('transport')
    expect(shownEventCategory(travelEvent('Florence arrives'))).toBe('flight')
    expect(shownEventCategory(travelEvent('Flight then train to Nagano'))).toBe('flight')
    expect(shownEventCategory({ title: 'Train museum', category: 'flight', metadata: null })).toBe('flight')
  })
})

describe('a stay from a booking', () => {
  it('says "Staying here", so the row does not read as a second check-in (T57)', () => {
    const rows = deriveMilestones({ trip: { start_date: '2027-01-24', end_date: '2027-01-31' }, events: [], bookings: [{ id: 'b', title: 'Villa Shirakaba, 7 nights', status: 'confirmed', booking_date: '2027-01-24', end_date: '2027-01-31', vendor: 'hotel' }] } as never)
    expect(rows.filter((r) => r.kind === 'accommodation_span').map((r) => [r.title, r.subtitle])).toEqual([['Villa Shirakaba, 7 nights', 'Staying here']])
  })
})
