// @vitest-environment happy-dom
/** The quiet line for expenses still on this phone (P6 keeps them; the card only counts). */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, screen } from '@testing-library/react'

const kept = vi.fn()
vi.mock('../../expenses/lib/keptExpenses', () => ({ useKeptExpenseCount: (tripId?: string) => kept(tripId) }))

import { renderWithProviders } from '../../../test/renderWithProviders'
import { TripCard } from './TripCard'
import type { TripWithCount } from '../../../lib/queries/useTrip'

const trip = { id: 't1', name: 'Harbour', location: 'Lisbon', status: 'booking_details', start_date: '2027-01-01', end_date: '2027-01-05', confirmed_count: 2, participant_count: 2 } as unknown as TripWithCount

afterEach(cleanup)

describe('a trip card with expenses still on this phone', () => {
  it.each([
    [1, '1 expense on this phone, not added yet'],
    [3, '3 expenses on this phone, not added yet'],
  ])('says so for %i, for its own trip', (n, words) => {
    kept.mockReturnValue(n)
    renderWithProviders(<TripCard trip={trip} />)
    expect(screen.getByText(words)).toBeTruthy()
    expect(kept).toHaveBeenCalledWith('t1')
  })

  it('says nothing with none', () => {
    kept.mockReturnValue(0)
    renderWithProviders(<TripCard trip={trip} />)
    expect(screen.queryByText(/on this phone/)).toBeNull()
  })
})
