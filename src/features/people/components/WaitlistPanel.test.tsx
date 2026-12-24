// @vitest-environment happy-dom
// Somebody takes the offered place while the organiser is asked about taking it back: the step closes and says why.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

const toast = vi.hoisted(() => vi.fn())
vi.mock('../../../components/ui', async (actual) => ({ ...(await actual<object>()), useToast: () => ({ showToast: toast }) }))
vi.mock('../lib/useWaitlistOffer', () => ({ useOfferWaitlistSpot: () => ({ mutate: vi.fn() }), useClearWaitlistOffer: () => ({ mutateAsync: vi.fn() }) }))
vi.mock('./PersonRow', () => ({ PersonRow: () => null }))

import { WaitlistPanel } from './WaitlistPanel'
import type { ParticipantWithUser } from '../../../lib/queries/useTrip'

afterEach(cleanup)

const wanda = (confirmation_status: string, offer: string | null) =>
  ({ user_id: 'w', role: 'participant', active: true, confirmation_status, waitlist_offer_expires_at: offer, joined_at: '2027-01-01T00:00:00Z', user: { full_name: 'Wanda Waiting' } }) as unknown as ParticipantWithUser
const client = new QueryClient()
const panel = (p: ParticipantWithUser) => (
  <QueryClientProvider client={client}>
    <WaitlistPanel tripId="t" participants={[p]} isOrganizer capacityLimit={3} />
  </QueryClientProvider>
)

describe('the offer is taken while the take-back step is open', () => {
  it('closes and says there is nothing to take back, once', () => {
    const view = render(panel(wanda('waitlist', new Date(Date.now() + 3_600_000).toISOString())))
    fireEvent.click(screen.getByRole('button', { name: 'Withdraw offer' }))
    view.rerender(panel(wanda('confirmed', null)))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(toast).toHaveBeenCalledTimes(1)
    expect(toast).toHaveBeenCalledWith({ type: 'info', message: "They've just taken the place, so there's nothing to take back." })
  })
})
