// @vitest-environment happy-dom
// The date and time call sites (W2-D). One block per class of mistake in the FR-10 finding; each case fails on the code before the sweep.
// The device zone is set per case (Node re-reads process.env.TZ), so a run under any TZ checks the same things.
import { act, createElement } from 'react'
import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Deadline } from '../../components/ui/Deadline/Deadline'
import { ConditionalDependencyDisplay } from '../../components/ui/ConditionalDependencyDisplay/ConditionalDependencyDisplay'
import { TripProgressStrip } from '../../features/today/components/TripProgressStrip'
import { buildSectionInsert, emptyQuestion } from '../../features/plan/lib/addFlow'
import { replyByEnd } from '../../features/people/lib/replyBy'
import { rsvpStanding, tripPlaces } from '../../features/people/lib/rsvpStanding'
import { computeTodos } from '../todos/computeTodos'
import type { TripSnapshot } from '../todos/types'
import { todoClockKey } from '../queries/useTodos'
import { effectiveTripStage } from '../tripStage'
import { getTripTiming } from '../tripStatus'
import type { Trip } from '../../types'

const realTz = process.env.TZ
const deviceIn = (tz: string) => { process.env.TZ = tz }
afterEach(() => { process.env.TZ = realTz })

const ZONES = ['UTC', 'Asia/Hong_Kong', 'America/Los_Angeles', 'Pacific/Auckland']

function snapshot(trip: Partial<TripSnapshot['trip']>, over: Partial<TripSnapshot> = {}): TripSnapshot {
  return {
    trip: {
      id: 't', name: 'Japow', status: 'booking_details', start_date: '2027-03-06', end_date: '2027-03-13',
      confirmation_enabled: false, confirmation_deadline: null, base_currency: 'GBP', created_by: 'o', ...trip,
    },
    participants: [{ user_id: 'u', role: 'participant', active: true, confirmation_status: 'confirmed', user: { full_name: 'U', first_name: 'U' } }],
    sections: [], votes: [], actions: [], checklists: [], expenses: [], settlements: [], travelEvents: [],
    ...over,
  }
}

const task = (due: string) => ({ id: 'a', trip_id: 't', title: 'Book', assigned_to: 'u', due_date: due, deadline_kind: 'date' }) as unknown as TripSnapshot['actions'][number]

describe('stage and countdown: a trip is judged on its own calendar', () => {
  it('is ongoing from its first midnight in Hong Kong, not from 08:00', () => {
    // 20:00 UTC on 5 March is 04:00 on 6 March in Hong Kong.
    const now = new Date('2027-03-05T20:00:00Z')
    for (const zone of ZONES) {
      deviceIn(zone)
      const trip = { status: 'booked_awaiting_departure' as const, start_date: '2027-03-06', end_date: '2027-03-13', time_zone: 'Asia/Hong_Kong' }
      expect(effectiveTripStage(trip, now), zone).toBe('trip_ongoing')
    }
  })

  it('does not call tomorrow "Happening Now" west of UTC', () => {
    deviceIn('America/Los_Angeles')
    expect(getTripTiming('2026-11-17', '2026-11-20', '2026-11-16')?.label).toBe('Tomorrow')
  })
})

describe('to-dos: overdue turns at the trip\'s midnight, whoever is looking', () => {
  it('a to-do due on the 19th is overdue at 00:30 on the 20th in Tokyo, though the viewer is still on the 19th', () => {
    const now = new Date('2026-11-19T15:30:00Z')
    for (const zone of ZONES) {
      deviceIn(zone)
      const todos = computeTodos(snapshot({ time_zone: 'Asia/Tokyo' }, { actions: [task('2026-11-19')] }), 'u', now)
      expect(todos.find((t) => t.kind === 'task')?.overdue, zone).toBe(true)
    }
  })

  it('the memo key changes at the trip\'s midnight and when a deadline passes, and not every minute', () => {
    const snap = snapshot({ time_zone: 'Asia/Tokyo' }, {
      sections: [{ id: 's', title: 'Q', status: 'in_progress', vote_deadline: '2026-11-19T12:00:00Z', voting_method: 'single', metadata: null, options: [] }],
    })
    const key = (iso: string) => todoClockKey(snap, Date.parse(iso))
    expect(key('2026-11-19T11:00:00Z')).toBe(key('2026-11-19T11:59:00Z'))
    expect(key('2026-11-19T11:59:00Z')).not.toBe(key('2026-11-19T12:01:00Z'))
    expect(key('2026-11-19T14:59:00Z')).not.toBe(key('2026-11-19T15:01:00Z'))
  })
})

describe('reply-by: one answer for every viewer', () => {
  it('ends at the same instant for a Hong Kong, UK and Los Angeles viewer, for old and new rows', () => {
    const trip = { time_zone: 'America/Los_Angeles' }
    for (const stored of ['2026-11-18T00:00:00+00:00', '2026-11-19T07:59:59.999+00:00']) {
      const ends = ['Asia/Hong_Kong', 'Europe/London', 'America/Los_Angeles'].map((zone) => {
        deviceIn(zone)
        return new Date(replyByEnd(stored, trip)!).getTime()
      })
      expect(new Set(ends)).toEqual(new Set([Date.parse('2026-11-19T07:59:59.999Z')]))
    }
  })

  it('a new end-of-day row is closed the day after the date picked, not two days after', () => {
    const input = { confirmation_enabled: true, confirmation_deadline: '2026-11-19T07:59:59.999+00:00', time_zone: 'America/Los_Angeles' }
    const person = { user_id: 'u', confirmation_status: 'pending' }
    const s = rsvpStanding({ trip: input, stage: 'booking_details', person, places: tripPlaces(input, [person]), today: '2026-11-19', now: new Date('2026-11-19T12:00:00Z') })
    expect(s.kind).toBe('late')
  })
})

describe('calendar dates are never shown a day early', () => {
  it('a condition date reads the same west of UTC', () => {
    deviceIn('America/Los_Angeles')
    render(createElement(ConditionalDependencyDisplay, { conditionalType: 'date', conditionalDate: '2026-12-21' }))
    expect(screen.getByText('21 Dec 2026')).toBeTruthy()
  })
})

describe('forms type a time on the trip\'s clock', () => {
  it('"answer by 17:00" on a Tokyo trip is 08:00 UTC wherever it is typed; a full instant is kept', () => {
    const v = { ...emptyQuestion('GBP'), title: 'Q', answerBy: '2026-12-01T17:00' }
    for (const zone of ZONES) {
      deviceIn(zone)
      expect(buildSectionInsert(v, 'Asia/Tokyo').vote_deadline, zone).toBe('2026-12-01T08:00:00.000Z')
      expect(buildSectionInsert({ ...v, answerBy: '2026-12-01T17:00:00+00:00' }, 'Asia/Tokyo').vote_deadline, zone).toBe('2026-12-01T17:00:00.000Z')
    }
  })
})

describe('screens left open move on by themselves', () => {
  it('the day-of-trip strip turns at the trip\'s midnight', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2027-03-06T14:59:30Z')) // 23:59:30 on day 1 in Tokyo
    const trip = { id: 't', name: 'Japow', start_date: '2027-03-06', end_date: '2027-03-13', time_zone: 'Asia/Tokyo' } as unknown as Trip
    render(createElement(TripProgressStrip, { trip }))
    expect(screen.getByText('Day 1 of 8')).toBeTruthy()
    await act(async () => { await vi.advanceTimersByTimeAsync(90_000) })
    expect(screen.getByText('Day 2 of 8')).toBeTruthy()
  })

  it('a deadline chip turns to passed without a reload', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-16T12:00:00Z'))
    render(createElement(Deadline, { date: '2026-11-16T12:01:30Z' }))
    expect(screen.getByText('1 minute left')).toBeTruthy()
    await act(async () => { await vi.advanceTimersByTimeAsync(120_000) })
    expect(screen.getByText(`Was due ${new Date('2026-11-16T12:01:30Z').getDate()} Nov`)).toBeTruthy()
  })
})
