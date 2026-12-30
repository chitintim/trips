// @vitest-environment happy-dom
/** The two readings of a suggestion's amount go away when one is tapped: the focus goes back to the amount. */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ToastProvider } from '../../../components/ui/Toast'
import { ProposalActionEditSheet } from './ProposalActionEditSheet'

vi.mock('../../../lib/supabase', async () => (await import('../../../test/supabaseMock')).supabaseModule())
vi.mock('../../../lib/queries/usePlanning', () => ({ useSections: () => ({ data: [] }) }))
vi.mock('../../../lib/queries/useTrip', () => ({ useTrip: () => ({ data: { base_currency: 'GBP' } }) }))

afterEach(cleanup)

it('a tapped reading sends the focus to the amount', () => {
  render(
    <ToastProvider>
      <ProposalActionEditSheet isOpen onClose={() => {}} tripId="t" action={{ type: 'create_expense_draft', description: 'Taxi', amount: 5, currency: 'GBP' }} onSave={() => {}} />
    </ToastProvider>
  )
  const amount = screen.getByRole('textbox', { name: 'Amount' })
  fireEvent.change(amount, { target: { value: '1,000' } })
  fireEvent.click(screen.getByRole('group', { name: /^Which / }).querySelector('button')!)
  expect(document.activeElement).toBe(amount)
  expect(screen.queryByRole('group', { name: /^Which / })).toBeNull()
})
