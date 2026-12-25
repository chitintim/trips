// @vitest-environment happy-dom
/** One amount "not picked yet" (review 140 fault S1): the list shows money, the sheet the same figure, and what is on no item apart. */
import { describe, it, expect, afterEach, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { ExpenseRow } from './ExpenseRow'
import type { ExpenseWithDetails } from '../../../lib/queries/useExpenses'
import type { ParticipantWithUser } from '../../../lib/queries/useTrip'

vi.mock('../../../lib/supabase', async () => (await import('../../../test/supabaseMock')).supabaseModule())

afterEach(cleanup)

const people = {
  u1: { user_id: 'u1', user: { id: 'u1', full_name: 'Marcus Bell' } },
  u2: { user_id: 'u2', user: { id: 'u2', full_name: 'Priya Shah' } },
} as unknown as Record<string, ParticipantWithUser>
const line = (id: string, total: number) => ({ id, quantity: 1, total_amount: total, subtotal: total, name_original: id, line_number: 1 })
const receipt = (claims: unknown[]) =>
  ({
    id: 'e1', description: 'Dinner', amount: 101, currency: 'GBP', base_currency_amount: 101, category: 'food', paid_by: 'u1', ai_parsed: true, status: 'unallocated',
    participant_ids: ['u1', 'u2'], splits: [], claims, line_items: [line('a', 90), line('b', 10)], allocation_link: { code: 'c' }, fx_rate: null,
  }) as unknown as ExpenseWithDetails

const row = (claims: unknown[], me = 'u2') =>
  render(<ExpenseRow expense={receipt(claims)} participantsByUserId={people} baseCurrency="GBP" currentUserId={me} onOpen={() => {}} onOpenClaim={() => {}} />)

const said = () => document.body.textContent!.replace(/\s+/g, ' ')

describe('a receipt in the Money list', () => {
  it('asks by first name', () => {
    row([])
    expect(said()).toContain('Marcus paid · what did you have?')
  })
  it('says nobody has picked yet', () => {
    row([], 'u1')
    expect(said()).toContain('You paid · nobody has picked yet')
  })
  it('says money, not a count of items', () => {
    // One item of two, but £90 of the £100 the items come to; the £1 on no item is not in either figure.
    row([{ line_item_id: 'a', user_id: 'u2', quantity_claimed: 1, amount_owed: 90 }], 'u1')
    expect(said()).toContain('You paid · none of it is yours · £90.00 of £100.00 picked')
  })
  it('says what of the total is on no item, so that the two totals on the row do not disagree', () => {
    row([{ line_item_id: 'a', user_id: 'u2', quantity_claimed: 1, amount_owed: 90 }], 'u1')
    expect(said()).toContain('£90.00 of £100.00 picked · £1.00 on no item')
  })
})
