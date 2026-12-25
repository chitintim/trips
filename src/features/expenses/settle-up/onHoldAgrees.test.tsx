// @vitest-environment happy-dom
/**
 * "Hold off paying" is said for one thing only: payments the READER made that look the same and are not all answered (`payOnHold`). Today, the to-do
 * line in the app and on the server, and Settle up give the same answer for every person on random trips with look-alike payments (review 171 M2).
 */
import { cleanup, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ me: '', expenses: [] as unknown[], settlements: [] as unknown[] }))
const IDS = vi.hoisted(() => ['anna', 'ben', 'cal', 'dee', 'eve'])
const people = vi.hoisted(() => ['anna', 'ben', 'cal', 'dee', 'eve'].map((id) => ({ user_id: id, role: id === 'anna' ? 'organizer' : 'participant', active: true, confirmation_status: 'confirmed', user: { id, full_name: `${id[0]!.toUpperCase()}${id.slice(1)} Person` } })))
const trip = vi.hoisted(() => ({ id: 't', name: 'Trip', base_currency: 'GBP', start_date: '2027-03-01', end_date: '2027-03-07', status: 'booking_details', confirmation_enabled: false, settlement_snapshot: null }))
const { read, write } = vi.hoisted(() => ({
  read: (data: unknown) => ({ data, isSuccess: true, isError: false, isPending: false, isLoading: false, refetch: async () => ({ data }) }),
  write: () => ({ mutate: () => undefined, mutateAsync: async () => undefined, isPending: false }),
}))
vi.mock('../../../lib/supabase', async () => (await import('../../../test/supabaseMock')).supabaseModule())
vi.mock('../../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: state.me } }) }))
vi.mock('../../../hooks/useTripPermissions', () => ({ useTripPermissions: () => ({ canManageTrip: false, isTripOrganizer: false }) }))
vi.mock('../../../lib/queries/useTrip', () => ({ useTrip: () => read(trip), useTrips: () => read([]), useParticipants: () => read(people), useAllParticipants: () => read(people) }))
vi.mock('../../../lib/queries/useExpenses', () => ({ useShareLeftovers: write, useLeftoversPreview: () => read(undefined), useExpenses: () => read({ expenses: state.expenses, settlements: state.settlements }) }))
vi.mock('../../../lib/queries/useSettlements', () => ({
  useSettlements: () => read(state.settlements), useSettlementCarryovers: () => read([]), fetchSettlements: async () => state.settlements,
  useUpdateSettlementStatus: write, useFreezeSettlements: write, useUnfreezeSettlements: write, useCreateSettlementCarryover: write, useSettleOnBehalf: write,
  useReceiverDisputeReceipt: write, useRetractPayment: write, useAskReceiverAgain: write, useRemoveDuplicateSettlement: write, confirmReceivedPayment: async () => true,
}))
vi.mock('./pay/usePayees', () => ({ PAYEES_KEY: 'payees', EMPTY_PAYEE: { handles: {}, other: { rails: [] } }, usePayees: () => read({}) }))
vi.mock('./useCarryoverCandidates', () => ({ useCarryoverCandidates: () => read([]) }))
vi.mock('../../../lib/queries/useActivityFeed', () => ({ useActivityFeed: () => read([]), useLogActivity: write }))
vi.mock('../../organizer/lib/activity', () => ({ useTripActivityLog: () => () => undefined }))
vi.mock('../money-space/useMoneyInputsSettled', () => ({ useMoneyInputsSettled: () => true }))
vi.mock('../../../lib/queries/useTripSecrets', () => ({ useTripSecrets: () => [] }))

import { renderWithProviders } from '../../../test/renderWithProviders'
import { ToastProvider } from '../../../components/ui/Toast'
import { SettleUpTab } from './SettleUpTab'
import { useMoneyPosition } from '../../today/lib/useMoneyPosition'
import { payLine } from '../../today/lib/costSoFar'
import { computeInfo } from '../../../lib/todos/computeTodos'
import { moneyForTodos } from '../../../lib/queries/useTodos'
import { heldPayers, payOnHold, positions } from '../../../lib/money/position'
import type { TripSnapshot } from '../../../lib/todos/types'
import type { Trip } from '../../../types'

// Named in a variable so the app's type check does not follow it into the server's files.
const SERVER = '../../../../supabase/functions/_shared/todos/computeTodos'
const NOW = new Date('2027-03-20T09:00:00Z')

function random(seed: number) {
  let s = seed
  return (n: number) => {
    s = (s * 48271) % 2147483647
    return s % n
  }
}

function make(seed: number) {
  const r = random(seed)
  const expenses = Array.from({ length: 1 + r(4) }, (_, i) => {
    const payer = IDS[r(5)]!
    const share = 10 * (1 + r(20))
    const others = IDS.filter((id) => id !== payer && r(2) === 0)
    const among = others.length ? others : [IDS[(IDS.indexOf(payer) + 1) % 5]!]
    return { id: `e${i}`, trip_id: 't', description: 'x', amount: share * among.length, currency: 'GBP', fx_rate: null, paid_by: payer, status: null, ai_parsed: false, payment_date: '2027-03-02', line_items: [], claims: [], splits: among.map((id) => ({ user_id: id, amount: share })) }
  })
  // one or two sets of payments that look the same, between any two people, some of them answered
  const settlements = Array.from({ length: 1 + r(2) }, (_, g) => {
    const from = IDS[r(5)]!
    const to = IDS[(IDS.indexOf(from) + 1 + r(4)) % 5]!
    const amount = 1 + r(15)
    return Array.from({ length: 2 + r(2) }, (_, i) => ({ id: `g${g}-${i}`, trip_id: 't', from_user_id: from, to_user_id: to, amount, currency: 'GBP', status: i === 0 && r(3) === 0 ? 'confirmed' : 'marked_paid', created_at: `2027-03-0${8 + g}T00:0${i}:00.000Z`, settled_at: null, receipt_disputed_at: null, notes: null, payment_method: null }))
  }).flat()
  return { expenses, settlements }
}

const HOLD = /hold off/
const INVITE = /You can pay now/

describe('on hold: one answer for one person', () => {
  it('on random trips, Today, both to-do lines and Settle up agree', async () => {
    const server = (await import(/* @vite-ignore */ SERVER)) as { computeInfo: typeof computeInfo }
    const seen = { held: 0, invited: 0, otherPeoples: 0 }
    for (let seed = 1; seed <= 250; seed++) {
      const { expenses, settlements } = make(seed)
      state.expenses = expenses
      state.settlements = settlements
      const input = { expenses: expenses as never, settlements: settlements as never, participantIds: IDS, baseCurrency: 'GBP' }
      const stands = positions(input)
      const held = heldPayers(input)
      for (const me of IDS) {
        if ((stands.get(me) ?? 0) >= 0 || held.has(me)) continue
        state.me = me
        const want = payOnHold(settlements as never, me, 'GBP') > 0
        const context = `seed ${seed}, ${me}`
        // the rule itself: a payment of mine that looks like another of mine, not all of them answered
        expect(want, context).toBe(settlements.some((s) => s.from_user_id === me && s.status === 'marked_paid'))
        if (!want && settlements.length) seen.otherPeoples++

        const position = renderHook(() => useMoneyPosition(trip as unknown as Trip)).result.current!
        const today = payLine({ position, frozen: false }).text
        if (!position.view.check) expect([HOLD.test(today), INVITE.test(today)], `Today: ${context}: ${today}`).toEqual([want, !want])

        const snapshot = { trip, participants: people, allParticipants: people, sections: [], votes: [], passes: [], actions: [], checklists: [], expenses, settlements, travelEvents: [], bookings: [], ...moneyForTodos(trip as never, IDS, expenses as never, settlements as never, [], NOW) } as unknown as TripSnapshot
        for (const [where, info] of [['app', computeInfo], ['server', server.computeInfo]] as const) {
          const line = info(snapshot, me, NOW).map((i) => i.text).join(' ')
          if (!/counting/.test(line)) expect([HOLD.test(line), INVITE.test(line)], `to-do, ${where}: ${context}: ${line}`).toEqual([want, !want])
        }

        renderWithProviders(<ToastProvider><SettleUpTab trip={trip as unknown as Trip} /></ToastProvider>)
        const sheet = document.body.textContent!
        expect([HOLD.test(sheet), INVITE.test(sheet)], `Settle up: ${context}: ${sheet}`).toEqual([want, !want])
        cleanup()
        seen[want ? 'held' : 'invited']++
      }
    }
    expect(seen.held).toBeGreaterThan(30)
    expect(seen.invited).toBeGreaterThan(100)
    expect(seen.otherPeoples).toBeGreaterThan(100)
  }, 120_000)
})
