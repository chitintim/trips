/**
 * Why record_payment would refuse a payment whatever the person answers, so that "is it the same one?" is not asked when the write cannot happen.
 */
import type { QueryClient } from '@tanstack/react-query'
import { queryKeys } from '../../../lib/queries/queryKeys'
import { isDeletedMember } from '../../../lib/deletedMember'
import { toMinorUnits } from '../../../lib/money'
import type { ParticipantWithUser } from '../../../lib/queries/useTrip'
import type { ExpenseWithDetails } from '../../../lib/queries/useExpenses'
import type { Settlement, SettlementCarryover } from '../../../lib/queries/useSettlements'
import { ARCHIVED_REFUSAL, tripWriteState } from '../../trip-lifecycle/lib/tripWritable'
import { computeBalances, withMoneyParticipants } from '../lib/balances'
import { DELETED_REFUSAL } from './recordPaymentLogic'

export interface RefusalMoney {
  expenses: ExpenseWithDetails[]
  settlements: Settlement[]
  carryovers: SettlementCarryover[]
}

/** The database's rule (guard_deleted_money): a deleted account takes a payment only where it settles what is left. */
export function deletedPartyRefused(money: RefusalMoney, memberIds: string[], base: string, deletedId: string, payerId: string, amountMinor: number): boolean {
  const { expenses, settlements, carryovers } = money
  const ids = withMoneyParticipants(memberIds, expenses, settlements, base, carryovers)
  const net = computeBalances(expenses, settlements, ids, base, carryovers).balances.find((b) => b.userId === deletedId)?.netBalanceMinor ?? 0
  const left = deletedId === payerId ? -net : net
  return left <= 0 || amountMinor > left + 1
}

/** From what the screens already hold; null when it is not known (the database still decides). */
export function refusedAnyway(queryClient: QueryClient, tripId: string, p: { from: string; to: string; amountMajor: number }): string | null {
  const trip = queryClient.getQueryData<{ base_currency?: string }>(queryKeys.tripDetail(tripId))
  if (tripWriteState(trip).archived) return ARCHIVED_REFUSAL
  const people = queryClient.getQueryData<ParticipantWithUser[]>(queryKeys.participants(tripId)) ?? []
  const deleted = people.find((x) => (x.user_id === p.from || x.user_id === p.to) && isDeletedMember(x))
  const expenses = queryClient.getQueryData<{ expenses: ExpenseWithDetails[] }>(queryKeys.expenses(tripId))?.expenses
  const settlements = queryClient.getQueryData<Settlement[]>(queryKeys.settlements(tripId))
  const carryovers = queryClient.getQueryData<SettlementCarryover[]>(queryKeys.settlementCarryovers(tripId))
  const base = trip?.base_currency
  if (!deleted || !expenses || !settlements || !carryovers || !base) return null
  return deletedPartyRefused({ expenses, settlements, carryovers }, people.map((x) => x.user_id), base, deleted.user_id, p.from, toMinorUnits(p.amountMajor, base)) ? DELETED_REFUSAL : null
}
