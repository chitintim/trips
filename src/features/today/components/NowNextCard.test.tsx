// @vitest-environment happy-dom
// NOW / NEXT comes from pickNowNext on the TRIP's clock: an all-day item never hides NOW, and the card is empty when nothing timed is left.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { screen } from '@testing-library/react'

const items = vi.hoisted(() => ({ current: [] as unknown[] }))
vi.mock('../../../lib/time', async (original) => {
  const time = await original<typeof import('../../../lib/time')>()
  return { ...time, formatPlanTime: (t: string, date: string, tz: string) => time.formatPlanTime(t, date, tz, 'Europe/London') }
})
vi.mock('../../plan', async () => ({ pickNowNext: (await import('../../plan/lib/nowNext')).pickNowNext, usePlanItems: () => ({ items: items.current }) }))
vi.mock('../../../lib/queries/usePlaces', () => ({ usePlaces: () => ({ data: [] }) }))
vi.mock('../../places', () => ({ googleMapsDirectionsUrl: () => '' }))

import { renderWithProviders } from '../../../test/renderWithProviders'
import { NowNextCard } from './NowNextCard'
import type { Trip } from '../../../types'

const trip = { id: 'trip-1', time_zone: 'Asia/Tokyo' } as unknown as Trip
const item = (over: Record<string, unknown>) => ({ stage: 'decided', date: '2027-01-12', startTime: null, endTime: null, allDay: false, placeId: null, ...over })

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  // 05:00 UTC is 14:00 on the trip's clock (Tokyo), whatever zone this machine is in
  vi.setSystemTime(new Date('2027-01-12T05:00:00Z'))
})
afterEach(() => vi.useRealTimers())

describe('NowNextCard', () => {
  it('shows NOW and NEXT on the trip clock, past an all-day item', () => {
    items.current = [
      item({ id: 'hotel', title: 'Hotel', allDay: true }),
      item({ id: 'lesson', title: 'Ski lesson', startTime: '09:00:00', endTime: '18:00:00' }),
      item({ id: 'dinner', title: 'Dinner', startTime: '19:30:00' }),
      item({ id: 'museum', title: 'Museum', date: '2027-01-13', startTime: '10:00:00' }),
    ]
    renderWithProviders(<NowNextCard trip={trip} />)
    expect(screen.getByText('Now')).toBeTruthy()
    expect(screen.getByText('Ski lesson')).toBeTruthy()
    expect(screen.getByText('Dinner')).toBeTruthy()
    expect(screen.getByText('19:30 Tokyo time')).toBeTruthy()
    expect(screen.queryByText('Hotel')).toBeNull()
  })

  it('names the day of an item that is not today, and renders nothing when there is nothing timed', () => {
    items.current = [item({ id: 'museum', title: 'Museum', date: '2027-01-13', startTime: '10:00:00' })]
    const first = renderWithProviders(<NowNextCard trip={trip} />)
    expect(screen.getByText('Wed 13 Jan 10:00 Tokyo time')).toBeTruthy()
    first.unmount()
    items.current = [item({ id: 'hotel', title: 'Hotel', allDay: true })]
    const { container } = renderWithProviders(<NowNextCard trip={trip} />)
    expect(container.textContent).toBe('')
  })
})
