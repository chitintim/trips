import { useMemo } from 'react'
import { Card, StatCard, Skeleton, Badge } from '../../../components/ui'
import { useAuth } from '../../../hooks/useAuth'
import { useExpenses } from '../../../lib/queries/useExpenses'
import { useSettlementCarryovers } from '../../../lib/queries/useSettlements'
import { useParticipants, useAllParticipants } from '../../../lib/queries/useTrip'
import { buildSettleUpPeople, LEFT_TRIP_SUFFIX } from '../settle-up/settleUpPeople'
import { formatMoney } from '../lib/formatMoney'
import { computePersonalOverview, computeCategoryBreakdown, computeDayBreakdown, computePaidVsOwed } from './personalAnalytics'
import { CategoryDonutChart } from './CategoryDonutChart'
import { DayByDayBarChart } from './DayByDayBarChart'
import { PaidVsOwedChart } from './PaidVsOwedChart'
import { ReceiptGallery } from './ReceiptGallery'
import { ExpenseFetchErrorState } from '../components/ExpenseFetchErrorState'
import type { Trip } from '../../../types'

export interface MySpendingTabProps {
  trip: Trip
}

/**
 * My Spending tab (plan §10 #7): personal analytics rebuilt with StatCards
 * + hand-rolled SVG charts (no chart library) + receipt gallery lightbox.
 */
export function MySpendingTab({ trip }: MySpendingTabProps) {
  const { user } = useAuth()
  const { data, isLoading, isError, refetch } = useExpenses(trip.id)
  const { data: participants = [] } = useParticipants(trip.id)
  const { data: allParticipants = [] } = useAllParticipants(trip.id)
  // Folded cross-trip carryovers move real money here -- without them the
  // "net balance" stat disagrees with the Money header/Settle Up.
  const { data: carryovers = [] } = useSettlementCarryovers(trip.id)

  const expenses = useMemo(() => data?.expenses ?? [], [data])
  const settlements = useMemo(() => data?.settlements ?? [], [data])
  // Same people set as Settle Up: roster plus anyone who left but is still in the money.
  const people = useMemo(
    () =>
      buildSettleUpPeople({ expenses, settlements, carryovers, baseCurrency: trip.base_currency, active: participants, all: allParticipants }).map(
        (p) => (p.left ? { ...p, name: `${p.name}${LEFT_TRIP_SUFFIX}` } : p)
      ),
    [expenses, settlements, carryovers, trip.base_currency, participants, allParticipants]
  )

  const overview = useMemo(
    () =>
      user
        ? computePersonalOverview(expenses, settlements, people.map((p) => p.userId), user.id, trip.base_currency, trip.start_date, trip.end_date, carryovers, trip.settlement_snapshot != null)
        : null,
    [expenses, settlements, people, user, trip.base_currency, trip.start_date, trip.end_date, carryovers, trip.settlement_snapshot]
  )

  const categoryBreakdown = useMemo(
    () => (user ? computeCategoryBreakdown(expenses, user.id, trip.base_currency) : []),
    [expenses, user, trip.base_currency]
  )

  const dayBreakdown = useMemo(
    () => (user ? computeDayBreakdown(expenses, user.id, trip.base_currency, trip.start_date, trip.end_date) : []),
    [expenses, user, trip.base_currency, trip.start_date, trip.end_date]
  )

  const paidVsOwed = useMemo(
    () => computePaidVsOwed(expenses, settlements, people, trip.base_currency, carryovers),
    [expenses, settlements, people, trip.base_currency, carryovers]
  )

  if (isLoading || (!overview && !isError)) {
    return (
      <div className="space-y-4">
        <Skeleton variant="card" height={100} />
        <Skeleton variant="card" height={200} />
      </div>
    )
  }

  if (isError || !overview) {
    return <ExpenseFetchErrorState label="your spending" onRetry={() => refetch()} />
  }

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <StatCard label="I paid" value={formatMoney(overview.totalPaidMajor, trip.base_currency)} size="sm" />
        <StatCard label="My share" value={formatMoney(overview.myShareMajor, trip.base_currency)} size="sm" />
        <StatCard
          label="Net balance"
          value={formatMoney(Math.abs(overview.netBalanceMajor), trip.base_currency)}
          delta={overview.netBalanceMajor >= 0 ? 'owed to you' : 'you owe'}
          deltaDirection={overview.netBalanceMajor >= 0 ? 'up' : 'down'}
          size="sm"
        />
        <StatCard label="Daily average" value={formatMoney(overview.dailyAverageMajor, trip.base_currency)} size="sm" />
      </div>

      {overview.expensesMissingRate.length > 0 && (
        <Badge variant="warning">
          ⚠️ {overview.expensesMissingRate.length} expense{overview.expensesMissingRate.length === 1 ? '' : 's'} missing FX rates — excluded above
        </Badge>
      )}

      <Card>
        <Card.Title>Spending by category</Card.Title>
        <Card.Content>
          <CategoryDonutChart entries={categoryBreakdown} currency={trip.base_currency} />
        </Card.Content>
      </Card>

      <Card>
        <Card.Title>Spend per day</Card.Title>
        <Card.Content>
          <DayByDayBarChart entries={dayBreakdown} currency={trip.base_currency} />
        </Card.Content>
      </Card>

      <Card>
        <Card.Title>Paid vs owed, by person</Card.Title>
        <Card.Content>
          <PaidVsOwedChart entries={paidVsOwed} currency={trip.base_currency} />
        </Card.Content>
      </Card>

      <Card>
        <Card.Title>Receipts</Card.Title>
        <Card.Content>
          <ReceiptGallery expenses={expenses} />
        </Card.Content>
      </Card>
    </div>
  )
}
