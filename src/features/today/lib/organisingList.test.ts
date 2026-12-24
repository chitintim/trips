import { describe, expect, it } from 'vitest'
import type { Todo } from '../../../lib/todos/types'
import { organisingList, type OrganisingInput } from './organisingList'

const NOW = Date.parse('2027-01-10T12:00:00Z')
const todo = (over: Partial<Todo>) =>
  ({ id: 'org_book:o', kind: 'org_book', group: 'organiser', title: 'Book: Lift pass', subtitle: null, overdue: false, link: '?open=book:o', ...over }) as Todo
const nothing: OrganisingInput = { deadlines: [], todos: [], winningDates: null, stage: null, waitingPeople: 0, readOnly: false, now: NOW }
const stage = { key: 'k', to: 'booked_awaiting_departure' as const, title: 'First booking recorded — mark as booked', detail: '', kind: 'advance' as const }

describe('the Organising list', () => {
  it.each<[string, Partial<OrganisingInput>, string[]]>([
    ['nothing to organise: only the way into the tools', {}, ['Organiser tools']],
    [
      'everything, in order: money deadlines, organiser to-dos, dates, stage, waiting, tools',
      {
        deadlines: [{ bookingId: 'b', title: 'Villa', deadline: '2027-01-11T12:00:00Z' }],
        todos: [todo({})],
        winningDates: '3–10 May 2027',
        stage,
        waitingPeople: 11,
      },
      ['Villa: free cancellation ends', 'Book: Lift pass', 'Set the trip dates', 'Mark the trip ready to go', 'Waiting on 11 people', 'Organiser tools'],
    ],
    ['one person waiting', { waitingPeople: 1 }, ['Waiting on 1 person', 'Organiser tools']],
    ['archived: nothing that changes the trip', { winningDates: '3–10 May 2027', stage, readOnly: true }, ['Organiser tools']],
  ])('%s', (_name, input, titles) => {
    expect(organisingList({ ...nothing, ...input }).map((r) => r.title)).toEqual(titles)
  })

  it('says how long is left in amber, and opens the bookings', () => {
    const [row] = organisingList({ ...nothing, deadlines: [{ bookingId: 'b', title: 'Villa', deadline: '2027-01-11T12:00:00Z' }] })
    expect(row).toMatchObject({ meta: '1\u00a0day left', tone: 'warn', action: { type: 'console', view: 'bookings' } })
  })

  it('a late organiser to-do says so and opens its own link', () => {
    const [row] = organisingList({ ...nothing, todos: [todo({ overdue: true, subtitle: null, due: '2027-01-05' })] })
    expect(row).toMatchObject({ meta: 'Was due 5 Jan', tone: 'danger', action: { type: 'link', link: '?open=book:o' } })
  })

  it.each([
    ['org_setup:question', 'question'],
    ['org_setup:invite', 'tools'],
  ])('%s is drawn with the %s icon', (id, icon) => {
    const rows = organisingList({ ...nothing, todos: [todo({ id, kind: 'org_setup' })] })
    expect(rows.map((r) => r.icon)).toEqual([icon, 'tools'])
  })

  it('puts whatever is due within 3 days first, the nearest first', () => {
    const rows = organisingList({
      ...nothing,
      deadlines: [{ bookingId: 'far', title: 'Coach', deadline: '2027-01-16T12:00:00Z' }],
      todos: [todo({ id: 'org_book:later' , title: 'Later' }), todo({ id: 'org_decide:q', title: 'Decide', due: '2027-01-11' })],
    })
    expect(rows.map((r) => r.title)).toEqual(['Decide', 'Coach: free cancellation ends', 'Later', 'Organiser tools'])
  })

  it.each([
    ['confirming_participants', "Start asking who's coming"],
    ['booking_details', 'Start planning'],
    ['booked_awaiting_departure', 'Mark the trip ready to go'],
  ] as const)('the stage row for %s says what it does', (to, title) => {
    expect(organisingList({ ...nothing, stage: { ...stage, to } })[0].title).toBe(title)
  })
})
