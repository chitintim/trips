// @vitest-environment happy-dom
// Codes and numbers: nothing before the server has them; then Copy, an organiser's add and change, and another person changing one meanwhile.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'

const none = vi.hoisted(() => () => ({ data: [] }))
const state = vi.hoisted(() => ({
  essentials: { available: false, items: [] as { id: string; kind: 'door'; label: string; value: string }[], save: vi.fn(), remove: vi.fn() },
  organiser: true,
}))
vi.mock('../../lib/queries/useEssentials', () => ({ useEssentials: () => state.essentials }))
vi.mock('../../lib/queries/useBookings', () => ({ useBookings: none }))
vi.mock('../../lib/queries/useTimeline', () => ({ useTimeline: none }))
vi.mock('../../lib/queries/usePlaces', () => ({ usePlaces: none }))
vi.mock('../../lib/queries/usePlanning', () => ({ useSections: none }))
vi.mock('../../lib/queries/useTrip', () => ({ useAllParticipants: none }))
vi.mock('../plan/lib/usePlanItems', () => ({ usePlanItems: () => ({ items: [] }) }))
vi.mock('../../hooks/useTripPermissions', () => ({ useTripPermissions: () => ({ canManageTrip: state.organiser }) }))
vi.mock('../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'me' } }) }))

import { renderWithProviders } from '../../test/renderWithProviders'
import { OnTripEssentials } from './OnTripEssentials'
import { ToastProvider } from '../../components/ui'
import type { Trip } from '../../types'

const trip = { id: 't', name: 'Japow', start_date: '2027-01-24', end_date: '2027-01-31', status: 'trip_ongoing', created_by: 'me' } as unknown as Trip
const ui = () => (
  <ToastProvider>
    <OnTripEssentials trip={trip} onOpenPlan={() => {}} />
  </ToastProvider>
)
const show = () => renderWithProviders(ui())
const door = { id: 'c1', kind: 'door' as const, label: 'Front door', value: '4471' }

beforeEach(() => {
  state.organiser = true
  state.essentials = { available: true, items: [door], save: vi.fn().mockResolvedValue(undefined), remove: vi.fn().mockResolvedValue(undefined) }
})
afterEach(cleanup)

describe('codes on Today', () => {
  it('draws nothing while the server does not have them: no card, no promise', () => {
    state.essentials = { ...state.essentials, available: false }
    const { container } = show()
    expect(container.textContent).toBe('')
  })

  it('shows a code with Copy; a member cannot add or change', () => {
    state.organiser = false
    show()
    expect(screen.getByText('4471')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Copy Front door' })).toBeTruthy()
    expect(screen.queryByText('Add a code or number')).toBeNull()
    expect(screen.queryByRole('button', { name: /^Front door/ })).toBeNull()
  })

  it('keeps many behind one row', () => {
    state.essentials.items = Array.from({ length: 10 }, (_, i) => ({ ...door, id: `c${i}`, label: `Code ${i}` }))
    show()
    expect(screen.queryByText('Code 0')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Codes and numbers (10)' }))
    expect(screen.getByText('Code 9')).toBeTruthy()
  })

  it('an organiser adds one, told who sees it', async () => {
    state.essentials.items = []
    show()
    fireEvent.click(screen.getByRole('button', { name: 'Add a code or number' }))
    const sheet = screen.getByRole('dialog', { name: 'Add a code or number' })
    expect(within(sheet).getByText('Everyone who is going can see this. It is never put in an email.')).toBeTruthy()
    fireEvent.change(within(sheet).getByLabelText('Label'), { target: { value: 'Chalet Wi-Fi' } })
    fireEvent.change(within(sheet).getByLabelText('Code or number'), { target: { value: 'snow1234' } })
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(state.essentials.save).toHaveBeenCalledWith({ kind: 'wifi', label: 'Chalet Wi-Fi', value: 'snow1234' }))
  })

  it('says when somebody else changed it meanwhile, and writes only on a second press', async () => {
    const view = show()
    fireEvent.click(screen.getByRole('button', { name: /^Front door/ }))
    const sheet = screen.getByRole('dialog', { name: 'Change code or number' })
    fireEvent.change(within(sheet).getByLabelText('Code or number'), { target: { value: '9999' } })
    state.essentials = { ...state.essentials, items: [{ ...door, value: '1234' }] }
    view.rerender(ui())
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    expect(within(sheet).getByRole('alert').textContent).toContain('it is now "Front door: 1234"')
    expect(state.essentials.save).not.toHaveBeenCalled()
    await Promise.resolve() // the form's double-tap guard lets go
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(state.essentials.save).toHaveBeenCalledWith({ id: 'c1', kind: 'door', label: 'Front door', value: '9999' }))
  })

  it('a save that fails keeps what was typed', async () => {
    state.essentials.save = vi.fn().mockRejectedValue(new Error('No connection'))
    show()
    fireEvent.click(screen.getByRole('button', { name: /^Front door/ }))
    const sheet = screen.getByRole('dialog', { name: 'Change code or number' })
    fireEvent.change(within(sheet).getByLabelText('Code or number'), { target: { value: '9999' } })
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    await screen.findByText('No connection')
    expect((within(sheet).getByLabelText('Code or number') as HTMLInputElement).value).toBe('9999')
  })
})
