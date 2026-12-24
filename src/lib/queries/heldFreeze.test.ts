/** The organiser's waiting-on list never says a held person has something to pay. */
import { describe, expect, it } from 'vitest'
import { shownWaitingOn, moneyForTodos } from './useTodos'
import type { TripSnapshot } from '../todos/types'

const NOW = new Date('2027-03-20T09:00:00Z')
const people = ['anna', 'ben', 'cat'].map((id) => ({ user_id: id, role: id === 'cat' ? 'organizer' : 'participant', active: true, confirmation_status: 'confirmed', user: { full_name: `${id} Person` } }))
const trip = { id: 't', base_currency: 'GBP', start_date: '2027-03-01', end_date: '2027-03-07', status: 'booking_details', settlement_snapshot: null }
const sent = { id: 'w', trip_id: 't', from_user_id: 'ben', to_user_id: 'anna', amount: 40, currency: 'GBP', status: 'marked_paid', created_at: '2027-03-05T00:00:00Z' }
const room = { id: 'e', trip_id: 't', description: 'Room', amount: 100, currency: 'GBP', fx_rate: null, paid_by: 'cat', line_items: [], claims: [], splits: [{ user_id: 'ben', amount: 100 }] }

const detail = (expenses: unknown[], settlements: unknown[]) => {
  const snapshot = { trip, participants: people, allParticipants: people, sections: [], votes: [], passes: [], actions: [], checklists: [], expenses, settlements, travelEvents: [], bookings: [], ...moneyForTodos(trip as never, ['anna', 'ben', 'cat'], expenses as never, settlements as never, [], NOW) } as unknown as TripSnapshot
  return shownWaitingOn(snapshot, NOW).byItem.find((i) => i.id.endsWith(':freeze'))?.detail
}

describe('under "Freeze balances"', () => {
  it('counts a held person apart', () => {
    expect(detail([], [sent])).toBe('1 person has a payment waiting to be confirmed')
  })
  it('counts both kinds', () => {
    expect(detail([room], [sent])).toBe('1 person has something to pay, 1 has a payment waiting to be confirmed')
  })
  it('keeps its words for people who really owe', () => {
    expect(detail([room], [])).toBe('1 person has something to pay')
  })
})
