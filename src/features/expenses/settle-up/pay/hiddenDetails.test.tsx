// @vitest-environment happy-dom
// A person whose payment details the viewer may not see is not a person who has none: say whom to ask.
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'

const h = vi.hoisted(() => ({ visible: false }))

vi.mock('../../../../lib/supabase', async () => (await import('../../../../test/supabaseMock')).supabaseModule())
vi.mock('../../../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'me' } }) }))
vi.mock('../../../../lib/queries/useTrip', () => ({
  useTrip: () => ({ data: { name: 'Japow 2027', created_by: 'sam' } }),
  useAllParticipants: () => ({ data: [] }),
  useParticipants: () => ({ data: [{ user_id: 'me', active: true, role: 'participant', user: { full_name: 'Ada Lovelace' } }, { user_id: 'olivia', active: true, role: 'organizer', user: { full_name: 'Olivia Harrington' } }] }),
}))
vi.mock('./usePayees', async (real) => ({ ...(await real<object>()), usePayees: () => ({ data: { olivia: { handles: {}, other: { rails: [] }, addedAt: null, changedAt: null, visible: h.visible } } }) }))
vi.mock('../../../../lib/queries/useExpenses', async (real) => ({ ...(await real<object>()), useExpenses: () => ({ data: { expenses: [] } }) }))
vi.mock('../../../../lib/queries/useSettlements', async (real) => ({ ...(await real<object>()), useSettlements: () => ({ data: [] }), useSettlementCarryovers: () => ({ data: [] }) }))

import { renderWithProviders } from '../../../../test/renderWithProviders'
import { ToastProvider } from '../../../../components/ui'
import { PayOptions } from './PayOptions'
import { PERMIT } from '../../../../test/payPermit'
import { RecordPaymentSheet } from '../RecordPaymentSheet'
import type { Payee } from './usePayees'

const hidden: Payee = { handles: {}, other: { rails: [] }, addedAt: null, changedAt: null, visible: false }
const panel = (over: { canPay?: false; viewerOrganises?: boolean; payee?: typeof hidden } = {}) =>
  render(
    <ToastProvider>
      <PayOptions payee={hidden} payeeName="Olivia Harrington" amountMinor={10000} currency="GBP" tripName="Japow 2027" onStart={() => {}} {...over} {...(over.canPay === false ? { canPay: false as const } : { canPay: true as const, permit: PERMIT })} />
    </ToastProvider>
  )

describe('payment details the viewer may not see', () => {
  it('says to ask an organiser, never that none were added, and the amount and reference can be copied', () => {
    panel()
    expect(screen.getByText("Ask an organiser for Olivia's payment details.")).toBeTruthy()
    expect(screen.queryByText(/hasn't added/)).toBeNull()
    expect(screen.getByRole('button', { name: 'Copy amount £100.00' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Copy reference' })).toBeTruthy()
  })

  it('tells an organiser to ask the person', () => {
    panel({ viewerOrganises: true })
    expect(screen.getByText('Ask Olivia how to pay.')).toBeTruthy()
    expect(screen.queryByText(/Ask an organiser/)).toBeNull()
  })

  it('once marked paid there is nothing left to ask', () => {
    expect(panel({ canPay: false }).container.querySelector('[data-testid="pay-options"]')).toBeNull()
  })

  it('"Record a payment" says it before and after an amount is typed', () => {
    renderWithProviders(
      <ToastProvider>
        <RecordPaymentSheet isOpen onClose={() => {}} tripId="t1" baseCurrency="GBP" frozen={false} />
      </ToastProvider>
    )
    fireEvent.change(screen.getByLabelText('Who did you pay?'), { target: { value: 'olivia' } })
    expect(screen.getByText("Ask an organiser for Olivia's payment details.")).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Amount (GBP)'), { target: { value: '12' } })
    expect(screen.getAllByText("Ask an organiser for Olivia's payment details.")).toHaveLength(1)
    expect(screen.queryByText(/hasn't added/)).toBeNull()
  })
})
