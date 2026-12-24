// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SinceYouLooked } from './SinceYouLooked'
import { seenKey } from './SinceYouLooked.store'
import { setSavedCopyAt } from '../../../lib/offline/savedCopy'

const data: Record<string, unknown[]> = {}
let failed = ''
const query = (name: string) => () => ({ data: data[name], isSuccess: failed !== name, isError: failed === name, isFetching: false })
vi.mock('../../../hooks/useAuth', () => {
  const user = { id: 'me' }
  return { useAuth: () => ({ user }) }
})
vi.mock('../../../lib/queries/useTrip', () => ({ useParticipants: () => query('participants')() }))
vi.mock('../../../lib/queries/usePlanning', () => ({ useSections: () => query('sections')(), useVotes: () => query('votes')() }))
vi.mock('../../../lib/queries/useTimeline', () => ({ useTimeline: () => query('events')() }))
vi.mock('../../../lib/queries/useBookings', () => ({ useBookings: () => query('bookings')() }))
vi.mock('../../../lib/queries/useSettlements', () => ({ useSettlements: () => query('settlements')() }))
vi.mock('../../../lib/queries/useNotes', () => ({ useNotes: () => query('notes')() }))
vi.mock('../../../lib/queries/useExpenses', () => {
  const none = { expenses: [] }
  return { useExpenses: () => ({ data: none, isSuccess: true, isError: false, isFetching: false }) }
})

const trip = { id: 't', start_date: '2027-01-24', end_date: '2027-01-31', base_currency: 'GBP', confirmation_enabled: false } as never
const key = seenKey('me', 't')
const event = (title: string) => ({ id: 'e', title, event_date: '2027-01-26', start_time: '19:00:00', category: 'food', metadata: null })
const open = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <SinceYouLooked trip={trip} />
      </MemoryRouter>
    </QueryClientProvider>
  )
/** The kept picture was taken two days ago. */
const age = () => localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key)!), at: Date.now() - 2 * 86400000 }))

/** Node's own `localStorage` shadows the test window's: a plain one stands in. */
function memoryStorage(): Storage {
  const kept = new Map<string, string>()
  return {
    get length() {
      return kept.size
    },
    key: (i: number) => [...kept.keys()][i] ?? null,
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, String(v)),
    removeItem: (k: string) => void kept.delete(k),
    clear: () => kept.clear(),
  }
}

beforeEach(() => {
  vi.stubGlobal('localStorage', memoryStorage())
  failed = ''
  setSavedCopyAt(null)
  for (const n of ['participants', 'sections', 'votes', 'events', 'bookings', 'settlements', 'notes']) data[n] = []
})
afterEach(cleanup)

describe('New since', () => {
  it('lists nothing on a first visit, the change on a later one, and nothing on the visit after', () => {
    const first = open()
    expect(screen.queryByTestId('since-row')).toBeNull()
    first.unmount()
    age()
    data.events = [event('Team dinner')]
    const second = open()
    expect(screen.getByTestId('since-row').textContent).toBe('Team dinner is on the plan, Tue 26 Jan, 19:00')
    second.unmount()
    open()
    expect(screen.queryByTestId('since-row')).toBeNull()
  })

  it('is put away by "Got it"', () => {
    open().unmount()
    age()
    data.events = [event('Team dinner')]
    open()
    fireEvent.click(screen.getByRole('button', { name: 'Got it' }))
    expect(screen.queryByTestId('since-row')).toBeNull()
  })

  it.each(['a saved copy is showing', 'a part failed to load'])('draws nothing and keeps the old picture while %s', (why) => {
    open().unmount()
    age()
    const before = localStorage.getItem(key)
    data.events = [event('Team dinner')]
    if (why.startsWith('a saved')) setSavedCopyAt(Date.now() - 3600000)
    else failed = 'notes'
    open().unmount()
    expect(screen.queryByTestId('since-row')).toBeNull()
    expect(localStorage.getItem(key)).toBe(before)
  })

  it('throws away a picture of another version', () => {
    localStorage.setItem(key, JSON.stringify({ at: 0, picture: { v: 0, parts: {} } }))
    data.events = [event('Team dinner')]
    open()
    expect(screen.queryByTestId('since-row')).toBeNull()
    expect(JSON.parse(localStorage.getItem(key)!).picture.v).toBe(1)
  })
})
