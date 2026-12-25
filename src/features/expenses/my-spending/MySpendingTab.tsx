import { useMemo } from 'react'
import { Banner, Card, Note, Section, Skeleton } from '../../../components/ui'
import { explainMoneyPosition } from '../../../lib/cost/moneyEquation'
import { buildMoneyPositionView } from '../money-space/moneyPositionView'
import { firstNames } from '../settle-up/firstNames'
import { SumRows } from '../components/SumRows'
import { standingSum } from './standingSum'
import { loadView } from '../../../lib/queries/loadView'
import { useAuth } from '../../../hooks/useAuth'
import { useExpenses } from '../../../lib/queries/useExpenses'
import { useCarriedBalances } from '../../../lib/queries/useCarriedBalances'
import { useParticipants, useAllParticipants, useTrips } from '../../../lib/queries/useTrip'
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
  const carried = useCarriedBalances(trip.id)
  const { carryovers } = carried

  // only to name a trip that money was carried to or from
  const { data: trips = [] } = useTrips()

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

  const standing = useMemo(() => {
    if (!user || participants.length === 0) return null
    const equation = explainMoneyPosition({
      expenses,
      settlements,
      participantUserIds: participants.map((p) => p.user_id),
      currentUserId: user.id,
      baseCurrency: trip.base_currency,
      carryovers,
      frozen: trip.settlement_snapshot != null,
      names: firstNames(allParticipants, participants),
      carryoverTripNames: Object.fromEntries(trips.map((t) => [t.id, t.name])),
    })
    return { equation, view: buildMoneyPositionView(equation) }
  }, [user, expenses, settlements, participants, allParticipants, trip.base_currency, trip.settlement_snapshot, carryovers, trips])

  // Saved figures with a failed refresh are shown as they are (143 item 10).
  const loaded = loadView(query, carried.query)
  if (loaded === 'loading' || (loaded === 'ready' && !overview)) {
    return <Skeleton variant="list" lines={6} />
  }

  if (loaded === 'failed' || !overview) {
    return <ExpenseFetchErrorState label="your spending" onRetry={() => { void refetch(); void carried.query.refetch() }} />
  }

  const money = (v: number) => formatMoney(v, trip.base_currency)
  const view = standing?.view
  const equation = standing?.equation
  const rows = equation && view ? standingSum(equation, view) : []
  // Money's own words about where they stand: the headline, why, and what happens next.
  const said = view ? [view.why, view.next, view.unlisted, view.stale, view.held?.ask].filter((l): l is string => !!l) : []

  return (
    <div className="space-y-6">
      {view && (
        <Card className="space-y-3">
          <div className="space-y-1">
            <p className="text-meta text-[var(--text-muted)]">Where you stand</p>
            <h2 className={`text-balance break-words text-heading tabular-nums ${view.tone === 'owed' ? 'text-[var(--text-success)]' : 'text-[var(--text-primary)]'}`}>{view.headline}</h2>
            {said.map((line) => (
              <Note key={line}>{line}</Note>
            ))}
          </div>
          {rows.length > 0 && <SumRows rows={rows} />}
          {view.foreignNote && <p className="text-meta text-[var(--text-muted)]">{view.foreignNote}</p>}
        </Card>
      )}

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
          <p className="pt-3 text-meta text-[var(--text-muted)]">Your share averages {money(overview.dailyAverageMajor)} a day of the trip.</p>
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
