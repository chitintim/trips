// @vitest-environment happy-dom
/** The one card for payments that look the same asks its question for however many there are, in words (147 HP 4). */
import { describe, expect, it, vi } from 'vitest'
import { screen } from '@testing-library/react'

vi.mock('../../../../lib/supabase', async () => (await import('../../../../test/supabaseMock')).supabaseModule())

import { renderWithProviders } from '../../../../test/renderWithProviders'
import { ToastProvider } from '../../../../components/ui'
import { LookAlikeCard } from './LookAlikeCard'
import type { DuplicatePaymentGroup } from '../../../../lib/money/position'

const group = (n: number) =>
  ({
    key: 'g', from: 'p', to: 'o', amount: 30, currency: 'GBP',
    rows: Array.from({ length: n }, (_, i) => ({ id: `s${i}`, status: 'marked_paid', created_at: '2026-01-01T00:00:00Z', settled_at: null, payment_method: null, notes: null })),
  }) as unknown as DuplicatePaymentGroup

describe('LookAlikeCard', () => {
  it.each([
    [2, 'The two look the same. Did you get one payment or two?'],
    [3, 'The three look the same. Did you get one payment or three?'],
  ])('%i payments', (n, question) => {
    renderWithProviders(
      <ToastProvider>
        <LookAlikeCard tripId="t" group={group(n)} payerName="Priya" receiverName="Olivia" primary canDispute />
      </ToastProvider>
    )
    expect(screen.getByText(question)).toBeTruthy()
  })
})
