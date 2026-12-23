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

vi.mock('../../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'me' } }) }))
vi.mock('../../../lib/queries/useTripSecrets', () => ({ useTripSecrets: () => ['KX7P2Q'] }))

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
    fireEvent.click(screen.getByRole('switch', { name: /ask people if they're coming/i }))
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

describe('"Show this on the invitation too"', () => {
  const view = () => (
    <ToastProvider>
      <ConfirmationSettingsSheet isOpen onClose={vi.fn()} tripId="trip-1" isOrganizer />
    </ToastProvider>
  )
  const more = () => fireEvent.click(screen.getByRole('button', { name: /^More/ }))
  const box = () => screen.getByRole('checkbox', { name: 'Show this on the invitation too' }) as HTMLInputElement
  const type = (text: string) => fireEvent.change(screen.getByLabelText('Message to the group (optional)'), { target: { value: text } })
  const sent = () => (mutateAsync.mock.calls as unknown[][]).map((c) => c[0] as Record<string, unknown>)
  const TICKED = 'Anyone with the invite link can read this message, including later changes. Leave out addresses, codes and phone numbers.'
  const UNTICKED = 'Only people on the trip see it.'
  const CODE = 'This looks like a code or a password. Anyone with the invite link can read it.'
  const column = (row: Record<string, unknown>) => Object.assign(tripRow, { message_on_invite: false, message_on_invite_by: null }, row)

  it('is not drawn where the trip row has no such column', () => {
    open()
    more()
    expect(screen.queryByRole('checkbox', { name: 'Show this on the invitation too' })).toBeNull()
  })

  it('a message that already exists is not ticked, and an untouched box is not written', async () => {
    column({})
    open()
    more()
    expect(box().checked).toBe(false)
    expect(screen.getByText(UNTICKED)).toBeTruthy()
    save()
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1))
    expect('message_on_invite' in sent()[0]).toBe(false)
  })

  it('an empty message starts ticked once something is typed, can be unticked, and is never saved ticked while empty', async () => {
    column({ confirmation_message: null })
    open()
    more()
    expect(box().checked).toBe(false)
    type('Come along')
    expect(box().checked).toBe(true)
    expect(screen.getByText(TICKED)).toBeTruthy()
    fireEvent.click(box())
    expect(box().checked).toBe(false)
    fireEvent.click(box())
    type('  ')
    expect(box().checked).toBe(false)
    save()
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1))
    expect('message_on_invite' in sent()[0]).toBe(false)
  })

  it('warns about a saved code or a likely one, and about the 500 characters, only while ticked', () => {
    column({ confirmation_message: `Ref KX7P2Q. ${'x'.repeat(500)}` })
    open()
    more()
    expect(screen.queryByText(CODE)).toBeNull()
    expect(screen.queryByText('The invitation shows the first 500 characters.')).toBeNull()
    fireEvent.click(box())
    expect(screen.getByText(CODE)).toBeTruthy()
    expect(screen.getByText('The invitation shows the first 500 characters.')).toBeTruthy()
    type('The door code is 4471#')
    expect(screen.getByText(CODE)).toBeTruthy()
    type('See you there')
    expect(screen.queryByText(CODE)).toBeNull()
  })

  it('another organiser changes the words while it is open: said, and unticked', () => {
    column({ message_on_invite: true, message_on_invite_by: 'me' })
    const { rerender } = renderWithProviders(view())
    more()
    expect(box().checked).toBe(true)
    tripRow = { ...tripRow, confirmation_message: 'Their new words', message_on_invite: false, message_on_invite_by: null }
    rerender(view())
    expect(box().checked).toBe(false)
    expect(screen.getByText('Somebody else changed the message, so it no longer shows on the invitation.')).toBeTruthy()
  })

  it("new words over another organiser's tick untick the box; ticking it again is a second write", async () => {
    column({ message_on_invite: true, message_on_invite_by: 'them' })
    open()
    more()
    type('My words')
    expect(box().checked).toBe(false)
    expect(screen.getByText("You've changed the words, so tick the box again if they should show on the invitation.")).toBeTruthy()
    fireEvent.click(box())
    save()
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(2))
    expect(sent()[0]).toMatchObject({ confirmation_message: 'My words' })
    expect(sent()[1]).toEqual({ message_on_invite: true })
  })
})
