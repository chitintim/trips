import { useMemo } from 'react'
import { useParticipants, useTrip } from './useTrip'
import { useExpenses } from './useExpenses'
import { useSettlements } from './useSettlements'
import { useCarriedBalances } from './useCarriedBalances'
import { loadView } from './loadView'
import type { PositionInput } from '../money/position'
import { payGate, type PayGate } from '../money/payGate'

/**
 * The money of a trip as a screen needs it before it may say who owes what: the trip, the people on it, the expenses, the payments and the balances
 * carried from other trips. UNKNOWN IS NOT "NO": until all five have been read there is no `input`, and no `held`, to read.
 *   `pending`: on its way: wait. Otherwise a read failed (or no signal and nothing saved): say so, with `retry`.
 */
export type MoneyUnread = { known: false; pending: boolean; /** The balances carried from other trips are among what could not be read. */ carriedFailed: boolean; retry: () => void }

export type MoneyRead = MoneyUnread | { known: true; input: Required<PositionInput> }

/**
 * The gate (`payGate`) for one person, on the money as it has been read so far. `unknown` until all of it has; `pending`: on its way, otherwise a read
 * failed (or no signal and nothing saved): say so, with `retry`.
 */
export type PayAnswer = PayGate & { pending: boolean; carriedFailed: boolean; retry: () => void }

export function useMoneyRead(tripId: string | undefined): MoneyRead {
  const trip = useTrip(tripId)
  const people = useParticipants(tripId)
  const money = useExpenses(tripId)
  const payments = useSettlements(tripId)
  const carried = useCarriedBalances(tripId)
  const all = [trip, people, money, payments, carried.query]
  // once a read has failed it stays failed until it answers: see `pending` in `useCarriedBalances`
  const failedBefore = all.some((q) => q.data === undefined && !!q.errorUpdatedAt)
  const view = failedBefore ? 'failed' : loadView(...all)
  const carriedFailed = carried.query.data === undefined && (loadView(carried.query) === 'failed' || !!carried.query.errorUpdatedAt)
  const retry = () => {
    for (const q of all) if (q.data === undefined) void q.refetch()
  }
  const input = useMemo(
    () =>
      trip.data && people.data && money.data && payments.data && carried.known
        ? {
            expenses: money.data.expenses,
            settlements: payments.data,
            participantIds: people.data.map((p) => p.user_id),
            baseCurrency: trip.data.base_currency,
            carryovers: carried.carryovers,
            frozen: trip.data.settlement_snapshot != null,
          }
        : null,
    [trip.data, people.data, money.data, payments.data, carried.known, carried.carryovers]
  )
  return input ? { known: true, input } : { known: false, pending: view === 'loading', carriedFailed, retry }
}

export function usePayGate(tripId: string | undefined, userId: string | null | undefined): PayAnswer {
  const read = useMoneyRead(tripId)
  const input = read.known ? read.input : null
  const gate = useMemo(() => payGate(input, userId, !read.known && !read.pending), [input, userId, read])
  // (`Object.assign`, not a spread: a spread copy of the gate's answer is no longer one)
  if (!read.known) return Object.assign({}, gate, { pending: read.pending, carriedFailed: read.carriedFailed, retry: read.retry })
  // nobody signed in: nothing is theirs to pay, but nothing is offered on that either
  return Object.assign({}, gate, { pending: !userId, carriedFailed: false, retry: () => {} })
}
