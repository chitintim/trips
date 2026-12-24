// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { screen, fireEvent, waitFor } from '@testing-library/react'
import { renderWithProviders } from '../../../test/renderWithProviders'
import type { Trip } from '../../../types'

const mutateAsync = vi.fn()
const emailRows = vi.fn()

vi.mock('../../../components/ui', async (orig) => ({ ...(await orig<object>()), useToast: () => ({ showToast: vi.fn() }) }))
vi.mock('../../../lib/queries/useTrip', () => ({
  useUpdateTrip: () => ({ mutateAsync, isPending: false }),
  useTrip: () => ({ data: { id: 't1', time_zone: 'Asia/Hong_Kong' } }),
  useAllParticipants: () => ({ data: [{ user_id: 'u1', user: { full_name: 'Sam Lee', email: 's@x.com', avatar_url: null, avatar_data: null } }], isLoading: false }),
}))
vi.mock('../../../lib/queries/useTripContacts', () => ({
  useTripEmails: () => ({ available: false, emailOf: () => null, hasJoined: () => true }),
  useUnplacedPeople: () => ({ available: false, ids: new Set<string>(), give: vi.fn() }),
}))
vi.mock('../lib/useEmailLog', () => ({ EMAIL_LOG_PAGE: 200, useEmailLog: () => emailRows() }))

import { RemindersOffCard } from './RemindersOffCard'
import { EmailsPanel } from './EmailsPanel'

const trip = (over: Record<string, unknown>) =>
  ({ id: 't1', status: 'planning', start_date: '2099-01-10', end_date: '2099-01-12', chase_settings: null, ...over }) as unknown as Trip

const store = new Map<string, string>()
beforeEach(() => {
  mutateAsync.mockReset().mockResolvedValue({})
  store.clear()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
  })
})

describe('RemindersOffCard', () => {
  it('asks to turn reminders on and merges over the existing settings', async () => {
    renderWithProviders(<RemindersOffCard trip={trip({ chase_settings: { delay_hours: 24 } })} />)
    expect(screen.getByText('Reminders are off')).toBeTruthy()
    fireEvent.click(screen.getByText('Turn on'))
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ chase_settings: { delay_hours: 24, enabled: true, paused: false, auto_decide: false } }))
  })
  it('is hidden when reminders are on, and after Not now', () => {
    const on = renderWithProviders(<RemindersOffCard trip={trip({ chase_settings: { enabled: true } })} />)
    expect(on.queryByTestId('reminders-off-card')).toBeNull()
    on.unmount()
    renderWithProviders(<RemindersOffCard trip={trip({})} />)
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }))
    expect(screen.queryByTestId('reminders-off-card')).toBeNull()
    expect(localStorage.getItem('reminders-card-dismissed:t1')).toBe('1')
  })
  it('offers Resume for a paused trip', () => {
    renderWithProviders(<RemindersOffCard trip={trip({ chase_settings: { enabled: true, paused: true } })} />)
    expect(screen.getByText('Resume')).toBeTruthy()
  })
})

describe('EmailsPanel', () => {
  const row = (over: Record<string, unknown>) => ({
    id: 'n1', trip_id: 't1', user_id: 'u1', kind: 'unvoted_poll', entity_type: 'planning_section', entity_id: 'e1', channel: 'email',
    dedupe_key: 'k1', sent_at: '2026-12-20T00:30:00Z', status: 'sent', title: 'Where to stay', detail: null, ...over,
  })
  it('shows the saved title, the status chip, the reason, and the trip clock; hides the daily lock row', () => {
    emailRows.mockReturnValue({
      data: [
        row({}),
        row({ id: 'n2', dedupe_key: 'k2', kind: 'digest', title: null, entity_id: null }),
        row({ id: 'n3', dedupe_key: 'k3', user_id: 'gone', status: 'skipped', channel: 'skipped', detail: 'opted_out', title: null }),
      ],
      isLoading: false,
      isFetching: false,
    })
    renderWithProviders(<EmailsPanel tripId="t1" />)
    expect(screen.getByText(/"Where to stay"/)).toBeTruthy()
    expect(screen.getByText('Sent')).toBeTruthy()
    expect(screen.getByText(/They turned reminder emails off/)).toBeTruthy()
    expect(screen.getByText('A former member')).toBeTruthy()
    expect(screen.queryAllByText(/Daily email/)).toHaveLength(0)
    expect(screen.getAllByText(/20 Dec 2026, 08:30/).length).toBe(2)
    expect(screen.queryByText(/to-do since deleted/)).toBeNull()
  })
  it('filters to the emails that were not sent', () => {
    emailRows.mockReturnValue({
      data: [row({}), row({ id: 'n3', dedupe_key: 'k3', status: 'skipped', channel: 'skipped', detail: 'muted', title: 'Other' })],
      isLoading: false,
      isFetching: false,
    })
    renderWithProviders(<EmailsPanel tripId="t1" />)
    fireEvent.click(screen.getByText('Not sent (1)'))
    expect(screen.queryByText(/Where to stay/)).toBeNull()
    expect(screen.getByText(/Other/)).toBeTruthy()
  })
})
