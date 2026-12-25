// @vitest-environment happy-dom
/** Three payments that look the same: every sentence about them is true for three (triage A2, A7). */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

const write = vi.hoisted(() => () => ({ mutate: () => undefined, mutateAsync: async () => undefined, isPending: false }))
vi.mock('../../../lib/queries/useSettlements', () => ({ useRemoveDuplicateSettlement: write, useReceiverDisputeReceipt: write, useUpdateSettlementStatus: write }))
vi.mock('../../organizer/lib/activity', () => ({ useTripActivityLog: () => () => undefined }))

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ToastProvider } from '../../../components/ui/Toast'
import { DuplicatePaymentsNotice } from './DuplicatePaymentsNotice'
import { LookAlikeCard } from './view/LookAlikeCard'
import { findDuplicatePayments } from './settleUpLogic'

afterEach(cleanup)

const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `w${i}`, trip_id: 't', from_user_id: 'priya', to_user_id: 'olivia', amount: 30, currency: 'GBP', status: 'marked_paid', created_at: `2027-03-10T0${i}:00:00Z`, settled_at: `2027-03-10T0${i}:00:00Z`, receipt_disputed_at: null, notes: null, payment_method: null }))
const group = (n: number) => findDuplicatePayments(rows(n) as never, 'GBP')
const name = (id: string) => id[0]!.toUpperCase() + id.slice(1)
const draw = (node: React.ReactNode) => render(<QueryClientProvider client={new QueryClient()}><ToastProvider>{node}</ToastProvider></QueryClientProvider>)

describe('the "Take this one off?" step', () => {
  it.each([
    [2, 'The other one stays.', 'If Priya really paid twice, keep both.', 'Keep both'],
    [3, 'The other two stay.', 'If Priya really paid three times, keep all three.', 'Keep all three'],
    [4, 'The other three stay.', 'If Priya really paid four times, keep all four.', 'Keep all four'],
  ])('is true with %i payments', (n, stays, ifReal, keep) => {
    draw(<DuplicatePaymentsNotice groups={group(n)} canRemove tripId="t" baseCurrency="GBP" nameOf={name} />)
    fireEvent.click(screen.getByRole('button', { name: 'Take one off' }))
    const said = screen.getByRole('dialog', { name: 'Take this one off?' }).textContent!
    expect(said).toContain(`${stays} This can't be undone.`)
    expect(said).toContain(ifReal)
    expect(screen.getByRole('button', { name: keep })).toBeTruthy()
  })
})

describe('"they all arrived"', () => {
  it.each([
    [2, 'Two arrived, £60.00 in all'],
    [3, 'Three arrived, £90.00 in all'],
  ])('gives the total for %i', (n, words) => {
    draw(<LookAlikeCard tripId="t" group={group(n)[0]!} payerName="Priya" receiverName="Olivia" primary canDispute />)
    expect(screen.getByRole('button', { name: words })).toBeTruthy()
  })
})
