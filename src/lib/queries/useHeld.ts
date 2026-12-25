import { useMemo } from 'react'
import { useParticipants, useTrip } from './useTrip'
import { useExpenses } from './useExpenses'
import { useSettlements } from './useSettlements'
import { useCarriedBalances } from './useCarriedBalances'
import { loadView } from './loadView'
import { heldPayers, type PositionInput } from '../money/position'
import { heldAsk } from '../../features/expenses/lib/heldWords'

/**
 * The money of a trip as a screen needs it before it may say who owes what: the trip, the people on it, the expenses, the payments and the balances
 * carried from other trips. UNKNOWN IS NOT "NO": until all five have been read there is no `input`, and no `held`, to read.
 *   `pending`: on its way: wait. Otherwise a read failed (or no signal and nothing saved): say so, with `retry`.
 */
export type MoneyUnread = { known: false; pending: boolean; /** The balances carried from other trips are among what could not be read. */ carriedFailed: boolean; retry: () => void }

export type MoneyRead = MoneyUnread | { known: true; input: Required<PositionInput> }

/**
 * Is this person held (they owe only because of money not yet confirmed: `heldPayers`)? Three answers: yes, no, and not known yet. Only a known "no"
 * may be asked to pay, offered a way to say they have paid, or told an amount to pay.
 */
export type HeldAnswer = MoneyUnread | { known: true; held: false } | { known: true; held: true; /** What to do instead. */ ask: string }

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

export function useHeld(tripId: string | undefined, userId: string | null | undefined): HeldAnswer {
  const read = useMoneyRead(tripId)
  const input = read.known ? read.input : null
  const held = useMemo(() => (input ? heldPayers(input) : null), [input])
  if (!read.known) return read
  // nobody signed in: nothing is theirs to pay, but nothing is offered on that either
  if (!userId || !held) return { known: false, pending: true, carriedFailed: false, retry: () => {} }
  return held.has(userId) ? { known: true, held: true, ask: heldAsk(read.input.settlements, userId) } : { known: true, held: false }
}
