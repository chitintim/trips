import { useState } from 'react'
import { Button, Card, EmptyState } from '../../../components/ui'
import { formatDay } from '../../../lib/time'
import { ExpenseRow } from './ExpenseRow'
import { SettlementFeedRow } from './SettlementFeedRow'
import { classifyDayLabel } from '../lib/expenseRowInsights'
import type { ExpenseWithDetails } from '../../../lib/queries/useExpenses'
import type { MoneyFeedDayGroup } from '../lib/settlementFeed'
import type { ParticipantWithUser } from '../../../lib/queries/useTrip'

export interface ExpenseFeedProps {
  /** Day groups, newest first, carrying both spending and payments (settlementFeed.groupMoneyFeedByDay). */
  grouped: MoneyFeedDayGroup[]
  participantsByUserId: Record<string, ParticipantWithUser>
  baseCurrency: string
  currentUserId: string | undefined
  tripStartDate: string
  tripEndDate: string
  onOpen: (expense: ExpenseWithDetails) => void
  onOpenClaim: (code: string) => void
  /** The money cannot be changed (frozen or archived). */
  locked?: boolean
  onAddExpense?: () => void
  /** Organisers / admins see payment memos on other people's payments; everyone else only on their own. */
  canManage?: boolean
}

export const EXPENSES_PER_PAGE = 20

function dayHeading(date: string, start: string, end: string): string {
  const kind = classifyDayLabel(date, start, end)
  const label = formatDay(date)
  if (kind === 'pre-trip') return `Before the trip · ${label}`
  if (kind === 'post-trip') return `After the trip · ${label}`
  return label
}

/** Days newest first and open; 20 expenses, then "Show earlier". */
export function ExpenseFeed({ grouped, participantsByUserId, baseCurrency, currentUserId, tripStartDate, tripEndDate, onOpen, onOpenClaim, locked, onAddExpense, canManage = false }: ExpenseFeedProps) {
  const [limit, setLimit] = useState(EXPENSES_PER_PAGE)

  if (grouped.length === 0) {
    return <EmptyState compact title="No expenses yet" action={onAddExpense ? <Button onClick={onAddExpense}>Add expense</Button> : undefined} />
  }

  let left = limit
  const shown: MoneyFeedDayGroup[] = []
  for (const day of grouped) {
    if (left <= 0) break
    const expenses = day.expenses.slice(0, left)
    left -= expenses.length
    // A day cut short keeps its payments for the next page.
    shown.push({ date: day.date, expenses, settlements: expenses.length === day.expenses.length ? day.settlements : [] })
  }
  const more = grouped.reduce((n, d) => n + d.expenses.length, 0) > limit

  return (
    <div className="space-y-4">
      {shown.map((day) => (
        <div key={day.date}>
          <h3 className="pb-2 text-meta font-semibold text-[var(--text-muted)]">{dayHeading(day.date, tripStartDate, tripEndDate)}</h3>
          <Card noPadding>
            {day.expenses.map((expense) => (
              <ExpenseRow
                key={expense.id}
                expense={expense}
                participantsByUserId={participantsByUserId}
                baseCurrency={baseCurrency}
                currentUserId={currentUserId}
                locked={locked}
                onOpen={onOpen}
                onOpenClaim={onOpenClaim}
              />
            ))}
            {day.settlements.map((settlement) => (
              <SettlementFeedRow
                key={settlement.id}
                settlement={settlement}
                participantsByUserId={participantsByUserId}
                baseCurrency={baseCurrency}
                currentUserId={currentUserId}
                canManage={canManage}
              />
            ))}
          </Card>
        </div>
      ))}
      {more && (
        <Button variant="quiet" fullWidth onClick={() => setLimit((n) => n + EXPENSES_PER_PAGE)}>
          Show earlier
        </Button>
      )}
    </div>
  )
}
