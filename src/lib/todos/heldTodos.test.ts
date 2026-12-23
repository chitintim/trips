import { describe, expect, it } from 'vitest'
import { everyoneTodoIds, holdReason, isHoldingTodos, splitHeldTodos } from './heldTodos'
import type { SnapshotParticipant, SnapshotTrip, Todo, TodoKind, TripSnapshot } from './types'

const NOW = new Date('2027-01-08T12:00:00Z')
const trip: SnapshotTrip = {
  id: 't', name: 'Japow', status: 'booking_details', start_date: '2027-01-24', end_date: '2027-01-31', confirmation_enabled: true, confirmation_deadline: null, base_currency: 'GBP',
}
const snap = (me: Partial<SnapshotParticipant>, over: Partial<SnapshotTrip> = {}, others: SnapshotParticipant[] = []): TripSnapshot => ({
  trip: { ...trip, ...over }, participants: [{ user_id: 'me', active: true, confirmation_status: 'pending', ...me }, ...others], sections: [], votes: [], actions: [], checklists: [],
  expenses: [], settlements: [], travelEvents: [],
})
const holding = (...args: Parameters<typeof snap>) => isHoldingTodos(snap(...args), 'me', NOW)

describe('isHoldingTodos', () => {
  it('holds until the first reply, whatever the reply is', () => {
    expect(holding({})).toBe(true)
    for (const status of ['confirmed', 'interested', 'conditional', 'waitlist', 'declined', 'cancelled', null]) expect(holding({ confirmation_status: status })).toBe(false)
  })
  it('holds organisers too', () => expect(holding({ role: 'organizer' })).toBe(true))
  it('still holds when the trip is full or replies have closed: Today shows how to answer there', () => {
    expect(holding({}, { capacity_limit: 1 }, [{ user_id: 'x', active: true, confirmation_status: 'confirmed' }])).toBe(true)
    expect(holding({}, { confirmation_deadline: '2027-01-02' })).toBe(true)
    expect(holding({}, { status: 'booked_awaiting_departure' })).toBe(true)
  })
  it('holds nothing without reply tracking, once the trip is under way or over, or for someone not on it', () => {
    expect(holding({}, { confirmation_enabled: false })).toBe(false)
    expect(holding({}, { start_date: '2027-01-07' })).toBe(false)
    expect(holding({}, { start_date: '2026-12-01', end_date: '2026-12-08' })).toBe(false)
    expect(holding({ active: false })).toBe(false)
    expect(isHoldingTodos(snap({}), 'somebody-else', NOW)).toBe(false)
  })
})

describe('isHoldingTodos needs only the trip and the people', () => {
  it('answers without the rest of the snapshot, as the to-dos sheet asks it', () => {
    const { trip: t, participants } = snap({})
    expect(isHoldingTodos({ trip: t, participants }, 'me', NOW)).toBe(true)
  })
})

describe('splitHeldTodos', () => {
  const todo = (kind: TodoKind, group: Todo['group'] = 'personal') => ({ id: kind, kind, group }) as Todo
  const all = [todo('pay'), todo('rsvp'), todo('answer'), todo('task'), todo('claim'), todo('confirm_payment'), todo('travel'), todo('org_decide', 'organiser')]

  it('keeps the reply, money and organiser jobs; the rest waits', () => {
    const { shown, held } = splitHeldTodos(all, true)
    expect(shown.map((t) => t.kind)).toEqual(['pay', 'rsvp', 'claim', 'confirm_payment', 'org_decide'])
    expect(held.map((t) => t.kind)).toEqual(['answer', 'task', 'travel'])
  })
  it('changes nothing when not holding', () => expect(splitHeldTodos(all, false)).toEqual({ shown: all, held: [] }))
})

describe('to-dos for everyone also wait on the waitlist or while not sure', () => {
  const reason = (status: string, over: Partial<SnapshotTrip> = {}) => holdReason(snap({ confirmation_status: status }, over), 'me', NOW)
  it('names why', () => {
    expect([reason('pending'), reason('waitlist'), reason('interested'), reason('conditional'), reason('confirmed'), reason('declined')]).toEqual(['reply', 'place', 'decide', 'decide', null, null])
    expect(reason('waitlist', { confirmation_enabled: false })).toBeNull()
    expect(reason('interested', { start_date: '2027-01-07' })).toBeNull()
  })
  it('holds only what is for everyone: their own to-dos, questions and money never wait', () => {
    const t = (id: string, kind: TodoKind) => ({ id, kind, group: 'personal' }) as Todo
    const all = [t('task:everyone', 'task'), t('task:mine', 'task'), t('answer:q', 'answer'), t('pay:s', 'pay')]
    const everyone = everyoneTodoIds([{ id: 'everyone', assigned_to: null }, { id: 'mine', assigned_to: 'me' }] as unknown as TripSnapshot['actions'])
    expect(splitHeldTodos(all, 'place', everyone).held.map((x) => x.id)).toEqual(['task:everyone'])
    expect(splitHeldTodos(all, 'decide', everyone).shown.map((x) => x.id)).toEqual(['task:mine', 'answer:q', 'pay:s'])
  })
})
