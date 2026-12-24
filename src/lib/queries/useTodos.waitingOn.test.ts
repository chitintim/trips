import { describe, expect, it } from 'vitest'
import { shownWaitingOn } from './useTodos'
import { computeWaitingOn } from '../todos/computeTodos'
import { todoSurfaceCore } from './todoSurfaces'
import type { TripSnapshot } from '../todos/types'

const now = new Date('2027-01-05T12:00:00Z')
const person = (user_id: string, confirmation_status: string, full_name: string) =>
  ({ user_id, trip_id: 't', active: true, role: 'participant', confirmation_status, user: { id: user_id, full_name, first_name: full_name } }) as never

const snapshot: TripSnapshot = {
  trip: { id: 't', name: 'Japow', status: 'confirming_participants', start_date: '2027-02-06', end_date: '2027-02-13', confirmation_enabled: true, confirmation_deadline: null, base_currency: 'GBP' },
  participants: [person('yes', 'confirmed', 'Yes'), person('none', 'pending', 'None'), person('wait', 'waitlist', 'Wait'), person('maybe', 'interested', 'Maybe')],
  sections: [{ id: 's1', trip_id: 't', title: 'Where to stay', section_type: 'poll', status: 'voting', allow_multiple: false, vote_deadline: null, options: [{ id: 'o1', title: 'A', status: 'proposed' }, { id: 'o2', title: 'B', status: 'proposed' }] } as never],
  votes: [],
  actions: [{ id: 'a1', trip_id: 't', title: 'Buy travel insurance', assigned_to: null, due_date: null, status: 'open', completed_by: [], who_mode: 'everyone' } as never],
  checklists: [],
  expenses: [],
  settlements: [],
  travelEvents: [],
  bookings: [],
}

describe('who is counted on the organiser’s board (review 141, 5.4)', () => {
  const shown = shownWaitingOn(snapshot, now)

  it('lists for each person exactly the rows their own screen shows them', () => {
    for (const p of snapshot.participants) {
      const own = todoSurfaceCore(snapshot, p.user_id, now).todos.map((t) => t.id)
      expect((shown.byUser.get(p.user_id) ?? []).map((t) => t.id), p.user_id).toEqual(own)
      expect(shown.byPerson.find((w) => w.userId === p.user_id)?.count ?? 0).toBe(own.length)
    }
  })

  it('leaves the waitlist, not sure and no reply out of the to-dos for everyone, and keeps their reply', () => {
    const task = shown.byItem.find((i) => i.kind === 'task')
    expect(task?.userIds).toEqual(['yes'])
    expect(shown.byItem.find((i) => i.kind === 'rsvp')?.userIds).toContain('none')
    expect(shown.totalTodos).toBe(shown.byPerson.reduce((n, p) => n + p.count, 0))
    expect(shown.totalPeople).toBe(shown.byPerson.length)
    // the engine's per-person list is unchanged; an item with an "of N" names only the people in that N (review 159 M1)
    expect(computeWaitingOn(snapshot, now).byUser.get('none')?.map((t) => t.kind)).toContain('task')
    expect(computeWaitingOn(snapshot, now).byItem.find((i) => i.kind === 'task')?.userIds).toEqual(['yes'])
  })

  it('counts beside a list what the list shows: held people are in neither (round 2 ruling)', () => {
    const task = shown.byItem.find((i) => i.kind === 'task')!
    expect([task.done, task.total]).toEqual([0, task.userIds.length])
    const answer = shown.byItem.find((i) => i.kind === 'answer')!
    expect(answer.total).toBe(answer.done! + answer.userIds.length)
  })
})
