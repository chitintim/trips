/** Review 143 item 4 (T10): payments that look like the same one are ONE thing to answer, not one each. */
import { describe, expect, it } from 'vitest'
import { computeTodos, computeWaitingOn } from './computeTodos'
import type { SnapshotSettlement, TripSnapshot } from './types'

const NOW = new Date('2026-01-10T12:00:00Z')
const at = (hours: number) => new Date(Date.UTC(2026, 0, 1) + hours * 3_600_000).toISOString()
const who = (user_id: string, first_name: string, full_name = first_name) => ({ user_id, role: 'participant', active: true, confirmation_status: 'confirmed', user: { first_name, full_name } })
const pay = (id: string, hours: number, over: Partial<SnapshotSettlement> = {}): SnapshotSettlement =>
  ({ id, from_user_id: 'priya', to_user_id: 'olivia', amount: 30, currency: 'GBP', status: 'marked_paid', created_at: at(hours), ...over })
const snap = (settlements: SnapshotSettlement[], participants = [who('priya', 'Priya'), who('olivia', 'Olivia')]) =>
  ({
    trip: { id: 't', name: 'Japow', status: 'trip_ongoing', start_date: '2026-01-01', end_date: '2026-01-20', confirmation_enabled: false, confirmation_deadline: null, base_currency: 'GBP', created_by: 'x' },
    participants, sections: [], votes: [], actions: [], checklists: [], expenses: [], settlements, travelEvents: [],
  }) as unknown as TripSnapshot
const confirms = (s: TripSnapshot) => computeTodos(s, 'olivia', NOW).filter((t) => t.kind === 'confirm_payment')

describe('look-alike payments are one to-do', () => {
  it('two of them: one row for the oldest, asking whether it was one or two', () => {
    const rows = [pay('b', 2), pay('a', 0)]
    expect(confirms(snap(rows)).map((t) => [t.entityId, t.title, t.actionLabel])).toEqual([['a', 'Did you get one £30.00 from Priya, or two?', 'See the payments']])
    expect(computeWaitingOn(snap(rows), NOW).byPerson.find((p) => p.userId === 'olivia')?.count).toBe(1)
  })
  it('three or more: the question says how many, in words (147 HP 4)', () => {
    expect(confirms(snap([pay('a', 0), pay('b', 1), pay('c', 2)]))[0]!.title).toBe('Did you get one £30.00 from Priya, or three?')
    expect(confirms(snap(Array.from({ length: 11 }, (_, i) => pay(`p${i}`, i))))[0]!.title).toBe('Did you get one £30.00 from Priya, or 11?')
  })
  it('a chain, each within a day of the one before, is one group', () => {
    expect(confirms(snap([pay('a', 0), pay('b', 23), pay('c', 46)]))).toHaveLength(1)
  })
  it('a day or more apart, or another amount: two ordinary questions', () => {
    expect(confirms(snap([pay('a', 0), pay('b', 24)])).map((t) => t.actionLabel)).toEqual(['Answer', 'Answer'])
    expect(confirms(snap([pay('a', 0), pay('b', 1, { amount: 31 })]))).toHaveLength(2)
  })
  it('with only one still to answer (the other arrived, or was said not to have), the ordinary question', () => {
    for (const other of [{ status: 'confirmed' }, { receipt_disputed_at: at(3) }]) {
      expect(confirms(snap([pay('a', 0, other), pay('b', 1)])).map((t) => [t.entityId, t.title])).toEqual([['b', "Did Priya's £30.00 arrive?"]])
    }
  })
  it('two people with one first name are given their full names', () => {
    const crew = [who('priya', 'Priya', 'Priya Raman'), who('p2', 'Priya', 'Priya Shah'), who('olivia', 'Olivia')]
    expect(confirms(snap([pay('a', 0)], crew))[0]!.title).toBe("Did Priya Raman's £30.00 arrive?")
  })
})
