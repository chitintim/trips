// @vitest-environment happy-dom
/**
 * The balances carried from other trips move every figure, so no screen says one until they are read: a wait while they are on their way, and when they
 * cannot be had, "Couldn't load" or nothing at all (review 171 S2). One test per place; break a place's gate and its test goes red.
 */
import { cleanup, render, renderHook, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ carried: 'known' as 'pending' | 'failed' | 'known', refetch: vi.fn(), settlements: [] as unknown[] }))
const people = vi.hoisted(() => ['anna', 'ben'].map((id) => ({ user_id: id, role: id === 'anna' ? 'organizer' : 'participant', active: true, confirmation_status: 'confirmed', user: { id, full_name: `${id[0]!.toUpperCase()}${id.slice(1)} Person` } })))
const room = vi.hoisted(() => ({ id: 'e', trip_id: 't', description: 'Room', amount: 200, currency: 'GBP', fx_rate: null, paid_by: 'anna', status: 'confirmed', ai_parsed: false, payment_date: '2027-03-02', created_at: '2027-03-02T00:00:00Z', line_items: [], claims: [], splits: [{ user_id: 'anna', amount: 100 }, { user_id: 'ben', amount: 100 }] }))
const trip = vi.hoisted(() => ({ id: 't', name: 'Trip', base_currency: 'GBP', start_date: '2027-03-01', end_date: '2027-03-07', status: 'booking_details', settlement_snapshot: null }))
const read = vi.hoisted(() => (data: unknown) => ({ data, isSuccess: true, isError: false, isPending: false, isLoading: false, refetch: async () => ({ data }) }))

vi.mock('../../../lib/supabase', async () => (await import('../../../test/supabaseMock')).supabaseModule())
vi.mock('../../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'ben' } }) }))
vi.mock('../../../lib/queries/useTrip', () => ({ useTrip: () => read(trip), useTrips: () => read([]), useParticipants: () => read(people), useAllParticipants: () => read(people) }))
vi.mock('../../../lib/queries/useExpenses', () => ({ useExpenses: () => read({ expenses: [room], settlements: state.settlements }) }))
vi.mock('../../../lib/queries/useSettlements', () => ({
  useSettlements: () => read(state.settlements),
  useUpdateSettlementStatus: () => ({ mutate: () => undefined, isPending: false }),
  useSettlementCarryovers: () =>
    state.carried === 'known' ? read([]) : { data: undefined, isLoading: state.carried === 'pending', isError: state.carried === 'failed', errorUpdatedAt: state.carried === 'failed' ? 1 : 0, refetch: state.refetch },
}))
vi.mock('../../../lib/queries/useBookings', () => ({ useBookings: () => read([]) }))
vi.mock('../../../lib/queries/useClaimResponses', () => ({ withClaimResponses: (list: unknown) => list, useClaimResponses: () => ({ rows: [], available: true, isPending: false }), claimResponsesKey: () => ['r'] }))
vi.mock('../../../lib/queries/usePlanning', () => ({ useSections: () => read([]), useVotes: () => read([]), useQuestionPasses: () => ({ passes: [], available: true, isPending: false }), questionPassesKey: () => ['p'] }))
vi.mock('../../../lib/queries/useActions', () => ({ useActions: () => read([]), useTodoWhoSupport: () => true }))
vi.mock('../../../lib/queries/useChecklists', () => ({ useChecklists: () => read([]) }))
vi.mock('../../../lib/queries/useTimeline', () => ({ useTimeline: () => ({ ...read([]), status: 'success' }) }))

import { StatementSheet } from '../settle-up/statement/StatementSheet'
import { MySpendingTab } from '../my-spending/MySpendingTab'
import { BookedForYou } from '../../people/components/BookedForYou'
import { MarkPaidSheet } from '../settle-up/MarkPaidSheet'
import { PayReturnPrompt } from '../settle-up/pay/PayReturnPrompt'
import { askAboutPayment, clearPayment } from '../settle-up/pay/pendingPayment'
import { renderWithProviders } from '../../../test/renderWithProviders'
import { ToastProvider } from '../../../components/ui'
import { useSettleRows } from '../../people/lib/useSettleRows'
import { useChatLive } from '../../chat/lib/live'
import { recordPaymentModule } from '../../chat/actions/recordPayment'
import { useTripSnapshot } from '../../../lib/queries/useTodos'
import { usePayGate } from '../../../lib/queries/useHeld'
import { planPaymentLink } from '../../../pages/tripDeepLinks'
import type { ChatActionEnvelope } from '../../chat/lib/payload'
import type { Trip } from '../../../types'

afterEach(() => {
  cleanup()
  state.carried = 'known'
  state.settlements = []
  state.refetch.mockClear()
})

const t = trip as unknown as Trip
const skeleton = () => document.querySelector('[data-skeleton]')
const body = () => document.body.textContent!

describe('the statement', () => {
  const draw = () => render(<StatementSheet isOpen onClose={() => {}} trip={t} forUserId="ben" forName="Ben Person" />)
  it('is there once everything is read', () => {
    draw()
    expect(body()).toContain('£100.00')
  })
  it('waits while the carried balances are read', () => {
    state.carried = 'pending'
    draw()
    expect(body()).not.toContain('£')
    expect(skeleton()).toBeTruthy()
  })
  it('says it could not load when they cannot be had', () => {
    state.carried = 'failed'
    draw()
    expect(body()).toContain("Couldn't load this statement")
    expect(body()).not.toContain('£')
  })
})

describe('What you paid and owe', () => {
  const draw = () => render(<MemoryRouter><MySpendingTab trip={t} /></MemoryRouter>)
  it('is there once everything is read', () => {
    draw()
    expect(body()).toContain('£100.00')
  })
  it('waits while the carried balances are read', () => {
    state.carried = 'pending'
    draw()
    expect(body()).not.toContain('£')
    expect(skeleton()).toBeTruthy()
  })
  it('says it could not load when they cannot be had', () => {
    state.carried = 'failed'
    draw()
    expect(body()).toContain("Couldn't load your spending")
    expect(body()).not.toContain('£')
  })
})

describe('booked for you, and Settle up’s rows on other screens', () => {
  const booked = () => render(<BookedForYou tripId="t" userId="ben" activeUserIds={['anna', 'ben']} baseCurrency="GBP" frozen={false} />).container.textContent!
  it.each(['pending', 'failed'] as const)('say nothing about what is owed while the carried balances are %s', (carried) => {
    state.carried = carried
    expect(booked()).not.toContain('you owe')
    expect(renderHook(() => useSettleRows('t')).result.current).toBeNull()
  })
  it('say it once read', () => {
    expect(booked()).toContain('you owe £100.00')
    expect(renderHook(() => useSettleRows('t')).result.current).toHaveLength(1)
  })
})

describe('the held question, the payment link and the to-dos', () => {
  it.each(['pending', 'failed'] as const)('are not answered while the carried balances are %s', (carried) => {
    state.carried = carried
    const gate = renderHook(() => usePayGate('t', 'ben')).result.current
    expect(gate).toMatchObject({ kind: 'unknown', pending: carried === 'pending', carriedFailed: carried === 'failed' })
    const link = planPaymentLink('l', { userId: 'ben', gate, settlements: [{ id: 'l', from_user_id: 'ben', to_user_id: 'anna', status: 'suggested' }] })
    expect(link).toEqual({ space: 'money', open: { sheet: 'payment-wait' } })
  })
})

describe('the to-dos on a frozen trip', () => {
  it('are not listed or counted while the carried balances are unread', () => {
    Object.assign(trip, { settlement_snapshot: {} })
    try {
      for (const carried of ['pending', 'failed'] as const) {
        state.carried = carried
        const { snapshot, isError, isLoading } = renderHook(() => useTripSnapshot('t')).result.current
        expect([snapshot, isError, isLoading]).toEqual([null, carried === 'failed', carried === 'pending'])
      }
      state.carried = 'known'
      expect(renderHook(() => useTripSnapshot('t')).result.current.snapshot).not.toBeNull()
    } finally {
      Object.assign(trip, { settlement_snapshot: null })
    }
  })
})

describe('“Mark as paid” and “Did you pay?”', () => {
  const sheet = () => renderWithProviders(<ToastProvider><MarkPaidSheet isOpen onClose={() => {}} tripId="t" toName="Anna" settlement={{ id: 'l', from_user_id: 'ben', status: 'suggested' } as never} /></ToastProvider>)
  const question = () => {
    askAboutPayment({ userId: 'ben', tripId: 't', settlementId: null, toUserId: 'anna', toName: 'Anna', amountMinor: 10000, currency: 'GBP', method: 'Bank transfer', clientId: 'c' })
    renderWithProviders(<ToastProvider><PayReturnPrompt tripId="t" userId="ben" /></ToastProvider>)
  }
  afterEach(clearPayment)

  it.each(['pending', 'failed'] as const)('offer nothing to press that says money was paid while the carried balances are %s', (carried) => {
    state.carried = carried
    sheet()
    expect(screen.queryByRole('button', { name: 'Mark as paid' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Try again' }) === null).toBe(carried === 'pending')
    cleanup()
    question()
    expect(screen.queryByRole('button', { name: /mark as paid/i })).toBeNull()
  })
  it('both do once they are read', () => {
    // frozen, with the payment on the list
    Object.assign(trip, { settlement_snapshot: {} })
    state.settlements = [{ id: 'l', from_user_id: 'ben', to_user_id: 'anna', amount: 100, currency: 'GBP', status: 'suggested', created_at: '2027-03-03T00:00:00Z' }]
    sheet()
    expect(screen.getByRole('button', { name: 'Mark as paid' })).toBeTruthy()
    cleanup()
    question()
    expect(screen.getByRole('button', { name: 'Yes, mark as paid' })).toBeTruthy()
    Object.assign(trip, { settlement_snapshot: null })
  })
  it('a held person is asked neither', () => {
    state.settlements = [{ id: 'w', from_user_id: 'anna', to_user_id: 'ben', amount: 150, currency: 'GBP', status: 'marked_paid', created_at: '2027-03-03T00:00:00Z' }]
    Object.assign(room, { paid_by: 'ben' })
    try {
      sheet()
      expect(screen.getByRole('dialog', { name: 'Nothing to pay yet' })).toBeTruthy()
      cleanup()
      question()
      expect(screen.queryByRole('button', { name: /mark as paid/i })).toBeNull()
    } finally {
      Object.assign(room, { paid_by: 'anna' })
    }
  })
})

describe('the assistant’s payment card', () => {
  const action = { id: 'a', kind: 'record_payment', status: 'proposed', params: { direction: 'i_paid', other_user_id: 'anna', amount_minor: 10000, currency: 'GBP', paid_on: '2027-03-02', method: null, note: null, client_id: 'c' }, basis: {} } as unknown as ChatActionEnvelope
  const live = () => renderHook(() => useChatLive(t, 'ben', false, true, true)).result.current!

  it.each(['pending', 'failed'] as const)('does not offer "I paid" while the carried balances are %s', (carried) => {
    state.carried = carried
    const now = live()
    expect(now.money).toBeUndefined()
    expect(recordPaymentModule.waits!(action, now)).toBe(true)
    expect(!!now.moneyUnread).toBe(carried === 'failed')
    now.moneyUnread?.retry()
    expect(state.refetch).toHaveBeenCalledTimes(carried === 'failed' ? 1 : 0)
  })
  it('does once they are read, and money received is never made to wait', () => {
    expect(recordPaymentModule.waits!(action, live())).toBe(false)
    state.carried = 'pending'
    expect(recordPaymentModule.waits!({ ...action, params: { ...action.params, direction: 'they_paid' } }, live())).toBe(false)
  })
})
