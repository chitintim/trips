// @vitest-environment happy-dom
/** A closed receipt says who closed it and no "Reply by" (P72). */
import { describe, it, expect, afterEach, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ToastProvider } from '../../../components/ui'
import { ClaimReplyBar } from './ClaimReplyBar'
import type { ReceiptColumns } from './receiptTable'

vi.mock('../../../lib/supabase', async () => (await import('../../../test/supabaseMock')).supabaseModule())

afterEach(cleanup)

const bar = (closedAt: string, payerName?: string) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ToastProvider>
        <ClaimReplyBar tripId="t" expenseId="e" userId="u2" columns={{ claimDeadline: '2027-01-08T18:00:00Z', claimsClosedAt: closedAt, claimsSentAt: '2026-12-20T10:00:00Z' } as ReceiptColumns} response={null} isPayer={!payerName} hasOwnItems={false} putDownLine={null} canReply={false} frozen={false} payerName={payerName} />
      </ToastProvider>
    </QueryClientProvider>,
  )

describe('a closed receipt', () => {
  it('closed by hand before the reply-by time: who to ask', () => {
    bar('2026-12-24T12:00:00Z', 'Marcus')
    expect(screen.getByText("Marcus closed this on Thu 24 Dec. If something's wrong, ask Marcus.")).toBeTruthy()
    expect(screen.queryByText(/Reply by/)).toBeNull()
  })
  it('closed after it: the day', () => {
    bar('2027-01-11T12:00:00Z', 'Marcus')
    expect(screen.getByText('This closed on Mon 11 Jan.')).toBeTruthy()
  })
})
