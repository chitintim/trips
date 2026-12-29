// @vitest-environment happy-dom
// BUG-PEOPLE-08: switching RSVP tracking off must not erase the message, link, capacity and reply-by date. And the reply-by date is read and written on the trip's clock.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'

const mutateAsync = vi.fn(async () => undefined)
let tripRow: Record<string, unknown>
vi.mock('../../../lib/queries/useTrip', () => ({
  useTrip: () => ({ data: tripRow }),
  useUpdateTrip: () => ({ mutateAsync, isPending: false }),
  useParticipants: () => ({ data: [] }),
}))
vi.mock('../../../lib/queries/useConfirmations', () => ({
  useResetConfirmations: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useMoveWaitlistToPending: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))

import { renderWithProviders } from '../../../test/renderWithProviders'
import { ToastProvider } from '../../../components/ui'
import { ConfirmationSettingsSheet } from './ConfirmationSettingsSheet'

function open() {
  renderWithProviders(
    <ToastProvider>
      <ConfirmationSettingsSheet isOpen onClose={vi.fn()} tripId="trip-1" isOrganizer />
    </ToastProvider>
  )
}
const save = () => fireEvent.click(screen.getByRole('button', { name: /^save/i }))

beforeEach(() => {
  mutateAsync.mockClear()
  tripRow = {
    id: 'trip-1', confirmation_enabled: true, confirmation_message: 'We need firm yeses by the 5th.', full_cost_link: 'https://example.com/chalet', capacity_limit: 8,
    // 23:59:59.999 on Tue 5 Jan 2027, Tokyo
    confirmation_deadline: '2027-01-05T14:59:59.999Z', time_zone: 'Asia/Tokyo', estimated_accommodation_cost: null, accommodation_cost_currency: 'GBP',
  }
})

describe('ConfirmationSettingsSheet', () => {
  it('turning tracking off writes ONLY the switch: capacity, deadline, message and link stay on the trip', async () => {
    open()
    fireEvent.click(screen.getByRole('switch', { name: /enable confirmation tracking/i }))
    save()
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1))
    const sent = (mutateAsync.mock.calls[0] as unknown[])[0] as Record<string, unknown>
    expect(sent.confirmation_enabled).toBe(false)
    for (const k of ['confirmation_message', 'full_cost_link', 'capacity_limit', 'confirmation_deadline']) expect(k in sent).toBe(false)
  })

  it('saving with tracking on, nothing else changed, leaves the stored reply-by instant alone (it is written only when edited)', async () => {
    open()
    save()
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1))
    const sent = (mutateAsync.mock.calls[0] as unknown[])[0] as Record<string, unknown>
    expect(sent).toMatchObject({ confirmation_enabled: true, capacity_limit: 8, confirmation_message: 'We need firm yeses by the 5th.', full_cost_link: 'https://example.com/chalet' })
    expect('confirmation_deadline' in sent).toBe(false)
  })

  it('the reply-by date shows as the day on the trip\'s clock, and an edited one is stored as the END of that day there', async () => {
    open()
    const dateInput = document.querySelector('input[type="date"]') as HTMLInputElement
    expect(dateInput.value).toBe('2027-01-05')
    fireEvent.change(dateInput, { target: { value: '2027-01-08' } })
    save()
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1))
    const sent = (mutateAsync.mock.calls[0] as unknown[])[0] as Record<string, unknown>
    // 23:59:59.999 on 8 Jan in Tokyo (UTC+9) is 14:59:59.999 UTC
    expect(sent.confirmation_deadline).toBe('2027-01-08T14:59:59.999Z')
  })

  it('an old reply-by saved as midnight UTC of the date shows as that same date, in every zone', async () => {
    tripRow.confirmation_deadline = '2027-01-05T00:00:00+00:00'
    tripRow.time_zone = 'America/Los_Angeles'
    open()
    expect((document.querySelector('input[type="date"]') as HTMLInputElement).value).toBe('2027-01-05')
  })
})
