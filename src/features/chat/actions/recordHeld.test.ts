/** The assistant's "Record a payment" card refuses somebody who owes only because of money not yet confirmed (review 166 S2). */
import { describe, expect, it, vi } from 'vitest'

vi.mock('../../../lib/supabase', () => ({ supabase: {} }))

import { moduleFor } from './index'
import { envelope, liveFixture, ME, SAM } from '../lib/chatFixtures'
import { HELD_CONFIRM } from '../../expenses/lib/heldWords'

const action = envelope('record_payment', { direction: 'i_paid', other_user_id: SAM, amount_minor: 4000, currency: 'GBP', paid_on: '2026-11-16', method: null, note: null, client_id: 'c1' }, { basis: { seen_payment_ids: ['w'] } })
const sentToMe = { id: 'w', trip_id: 't1', from_user_id: SAM, to_user_id: ME, amount: 40, currency: 'GBP', status: 'marked_paid', created_at: '2026-11-10T10:00:00Z', receipt_disputed_at: null }
const live = (settlements: unknown[], expenses: unknown[] = []) => liveFixture({ now: new Date('2026-11-17T12:00:00Z'), money: { expenses, settlements, carryovers: [], responses: [] } as never })

describe('record a payment, for a held person', () => {
  it('refuses in the words of the confirm card', () => {
    expect(moduleFor('record_payment')!.recheck(action as never, live([sentToMe]))).toBe(HELD_CONFIRM)
  })

  it('does not refuse somebody who really owes it', () => {
    const lunch = { id: 'e', trip_id: 't1', description: 'Lunch', amount: 40, currency: 'GBP', fx_rate: null, paid_by: SAM, status: null, ai_parsed: false, payment_date: '2026-11-10', line_items: [], claims: [], splits: [{ user_id: ME, amount: 40 }] }
    expect(moduleFor('record_payment')!.recheck(action as never, live([], [lunch]))).toBeNull()
  })
})
