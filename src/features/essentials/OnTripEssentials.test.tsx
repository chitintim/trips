// @vitest-environment happy-dom
// Codes and numbers: nothing before the server has them; then Copy, an organiser's add and change, and another person changing one meanwhile.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'

const none = vi.hoisted(() => () => ({ data: [] }))
const state = vi.hoisted(() => ({
  essentials: { available: false, items: [] as { id: string; kind: 'door'; label: string; value: string }[], save: vi.fn(), remove: vi.fn() },
  organiser: true,
  unplaced: [] as string[],
}))
vi.mock('../../lib/queries/useEssentials', () => ({ useEssentials: () => state.essentials }))
vi.mock('../../lib/queries/useTripContacts', () => ({ useUnplacedPeople: () => ({ available: true, ids: state.unplaced, give: vi.fn() }) }))
vi.mock('../../lib/queries/useBookings', () => ({ useBookings: none }))
vi.mock('../../lib/queries/useTimeline', () => ({ useTimeline: none }))
vi.mock('../../lib/queries/usePlaces', () => ({ usePlaces: none }))
vi.mock('../../lib/queries/usePlanning', () => ({ useSections: none }))
vi.mock('../../lib/queries/useTrip', () => ({ useAllParticipants: none }))
vi.mock('../plan/lib/usePlanItems', () => ({ usePlanItems: () => ({ items: [] }) }))
vi.mock('../../hooks/useTripPermissions', () => ({ useTripPermissions: () => ({ canManageTrip: state.organiser }) }))
vi.mock('../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'me' } }) }))

import { renderWithProviders } from '../../test/renderWithProviders'
import { OrganiserCodesRow } from './components/OrganiserCodesRow'
import { OnTripEssentials } from './OnTripEssentials'
import { ToastProvider } from '../../components/ui'
import type { Trip } from '../../types'

const trip = { id: 't', name: 'Japow', start_date: '2027-01-24', end_date: '2027-01-31', status: 'trip_ongoing', created_by: 'me', confirmation_enabled: true } as unknown as Trip
const ui = () => (
  <ToastProvider>
    <OnTripEssentials trip={trip} onOpenPlan={() => {}} />
  </ToastProvider>
)
const show = () => renderWithProviders(ui())
const door = { id: 'c1', kind: 'door' as const, label: 'Front door', value: '4471' }

beforeEach(() => {
  state.organiser = true
  state.unplaced = []
  state.essentials = { available: true, items: [door], save: vi.fn().mockResolvedValue(undefined), remove: vi.fn().mockResolvedValue(undefined) }
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})
const onDay = (day: string) => vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${day}T12:00:00Z`) })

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
    onDay('2027-01-20')
    state.essentials.items = []
    show()
    fireEvent.click(screen.getByRole('button', { name: 'Add a code or number' }))
    const sheet = screen.getByRole('dialog', { name: 'Add a code or number' })
    expect(within(sheet).getByText('People who are going can see this. It is never put in an email.')).toBeTruthy()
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

describe('a place nobody gave', () => {
  const sentence = "You're down as coming, and an organiser still needs to give you a place. Once they have, door codes, tickets and how to pay people show here."
  it('says so in place of the codes, with no button, even when there is nothing else', () => {
    state.organiser = false
    state.unplaced = ['me']
    state.essentials = { ...state.essentials, available: false, items: [] }
    show()
    expect(screen.getByText(sentence)).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
  })
  it('a code kept from before the place was lost is not drawn, and is back once it is given', () => {
    state.organiser = false
    state.unplaced = ['me']
    const view = show()
    expect(screen.queryByText('4471')).toBeNull()
    state.unplaced = []
    view.rerender(ui())
    expect(screen.getByText('4471')).toBeTruthy()
    expect(screen.queryByText(sentence)).toBeNull()
  })
  it('somebody else’s missing place is not theirs, and an organiser reads the codes anyway', () => {
    state.unplaced = ['me']
    show()
    expect(screen.getByText('4471')).toBeTruthy()
    expect(screen.queryByText(sentence)).toBeNull()
  })
})

describe('codes before "Good to have" is on Today (Organising)', () => {
  const row = (t: Partial<Trip> & Record<string, unknown> = {}) =>
    renderWithProviders(
      <ToastProvider>
        <OrganiserCodesRow trip={{ ...trip, ...t } as Trip} />
      </ToastProvider>
    )

  it('names the day people see them, opens when empty, and the form says the same day', () => {
    onDay('2027-01-03')
    state.essentials.items = []
    row()
    fireEvent.click(screen.getByRole('button', { name: /Add door codes and Wi-Fi.*People who are going see them from 17 Jan/ }))
    const sheet = screen.getByRole('dialog', { name: 'Codes and numbers' })
    expect(within(sheet).getByText('Nothing has been added yet.')).toBeTruthy()
    fireEvent.click(within(sheet).getByRole('button', { name: 'Add a code or number' }))
    expect(screen.getByText('People who are going see this from 17 Jan, a week before the trip. It is never put in an email.')).toBeTruthy()
  })
  it('with no replies asked for, everyone on the trip sees them', () => {
    onDay('2027-01-03')
    row({ confirmation_enabled: false })
    fireEvent.click(screen.getByRole('button', { name: /Everyone on the trip sees them from 17 Jan/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Add a code or number' }))
    expect(screen.getByText('Everyone on the trip sees this from 17 Jan, a week before the trip. It is never put in an email.')).toBeTruthy()
  })
  it('has no date once the window is open', () => {
    onDay('2027-01-17')
    row()
    expect(screen.getByRole('button', { name: /Add door codes and Wi-Fi.*People who are going see them$/ })).toBeTruthy()
  })
  it('draws nothing while the server does not have codes', () => {
    state.essentials = { ...state.essentials, available: false }
    expect(row().container.textContent).toBe('')
  })
})
