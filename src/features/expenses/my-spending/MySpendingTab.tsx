import { useMemo } from 'react'
import { heldPayers } from '../../../lib/money/position'
import { HELD_RESULT } from '../../../lib/money/positionWords'
import { Banner, Card, Section, Skeleton } from '../../../components/ui'
import { MetaText } from '../../../components/ui/MetaText'
import { loadView } from '../../../lib/queries/loadView'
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
  const query = useExpenses(trip.id)
  const { data, refetch } = query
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

  // Saved figures with a failed refresh are shown as they are (143 item 10).
  const loaded = loadView(query)
  if (loaded === 'loading' || (loaded === 'ready' && !overview)) {
    return <Skeleton variant="list" lines={6} />
  }

  if (loaded === 'failed' || !overview) {
    return <ExpenseFetchErrorState label="your spending" onRetry={() => refetch()} />
  }

  const money = (v: number) => formatMoney(v, trip.base_currency)
  const owed = overview.netBalanceMajor >= 0
  // somebody who owes only because of money not yet confirmed is never told they owe (`heldPayers`): the figure is what would go back
  const held = !!user && heldPayers({ expenses, settlements, participantIds: people.map((p) => p.userId), baseCurrency: trip.base_currency, carryovers, frozen: trip.settlement_snapshot != null }).has(user.id)
  const figures: [string, string][] = [
    ['I paid', money(overview.totalPaidMajor)],
    ['My share', money(overview.myShareMajor)],
    ['Daily average', money(overview.dailyAverageMajor)],
  ]

  return (
    <div className="space-y-6">
      <Card className="space-y-3">
        <div>
          <p className="text-meta text-[var(--text-muted)]"><MetaText parts={['Where you stand', owed ? 'owed to you' : held ? HELD_RESULT.toLowerCase() : 'you owe']} /></p>
          <p className={`break-words text-title tabular-nums ${overview.netBalanceMajor > 0 ? 'text-[var(--text-success)]' : 'text-[var(--text-primary)]'}`}>{money(Math.abs(overview.netBalanceMajor))}</p>
        </div>
        <dl className="space-y-1 text-body">
          {figures.map(([label, value]) => (
            <div key={label} className="flex flex-wrap justify-between gap-x-3">
              <dt className="text-[var(--text-secondary)]">{label}</dt>
              <dd className="ml-auto min-w-0 text-right font-medium tabular-nums text-[var(--text-primary)] [overflow-wrap:anywhere]">{value}</dd>
            </div>
          ))}
        </dl>
      </Card>

      {overview.expensesMissingRate.length > 0 && (
        <Banner tone="warn">
          {overview.expensesMissingRate.length} expense{overview.expensesMissingRate.length === 1 ? '' : 's'} missing FX rates — excluded above
        </Banner>
      )}

      <Section title="Spending by category">
        <Card>
          <CategoryDonutChart entries={categoryBreakdown} currency={trip.base_currency} />
        </Card>
      </Section>

      <Section title="Spend per day">
        <Card>
          <DayByDayBarChart entries={dayBreakdown} currency={trip.base_currency} />
        </Card>
      </Section>

      <Section title="What each person paid, and their share">
        <Card>
          <PaidVsOwedChart entries={paidVsOwed} currency={trip.base_currency} />
        </Card>
      </Section>

      <Section title="Receipts">
        <Card>
          <ReceiptGallery expenses={expenses} />
        </Card>
      </Section>
    </div>
  )
}
