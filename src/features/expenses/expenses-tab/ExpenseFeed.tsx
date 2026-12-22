import { formatDay, useTodayLocal } from '../../../lib/time'
import { useCallback, useState } from 'react'
import { Button, EmptyState } from '../../../components/ui'
import { NoExpenses } from '../../../components/ui/illustrations'
import { ExpenseCard } from './ExpenseCard'
import { SettlementFeedRow } from './SettlementFeedRow'
import { formatMoneyMinor } from '../lib/formatMoney'
import { classifyDayLabel, computeDayGroupSummary, computeExpenseStake, isPastDate } from '../lib/expenseRowInsights'
import type { ExpenseWithDetails } from '../../../lib/queries/useExpenses'
import type { Settlement } from '../../../lib/queries/useSettlements'
import type { ParticipantWithUser } from '../../../lib/queries/useTrip'

export interface ExpenseFeedProps {
  /** Day groups carrying both spending AND transfers (settlementFeed.groupMoneyFeedByDay) -- a day can exist purely because payments happened on it. */
  grouped: Array<{ date: string; expenses: ExpenseWithDetails[]; settlements: Settlement[] }>
  /** Every trip participant keyed by user_id (payer + liable-avatar resolution, plan point 1). */
  participantsByUserId: Record<string, ParticipantWithUser>
  baseCurrency: string
  currentUserId: string | undefined
  /** Keys the collapsed/expanded-day sessionStorage state per trip (plan point 4). */
  tripId: string
  tripStartDate: string
  tripEndDate: string
  onEdit: (expense: ExpenseWithDetails) => void
  onOpenClaim: (code: string) => void
  /** The money cannot be changed (frozen or archived): no Edit, no claiming; an itemised receipt is still readable. */
  editDisabled?: boolean
  onAddExpense?: () => void
  /** Organisers / admins see payment memos on other people's payments; everyone else only on their own. */
  canManage?: boolean
}

/**
 * The card offers claiming from the claim link and the viewer's tag, so a row that cannot be changed is shown without them
 * (the link is offered underneath as "See who had what").
 */
function asReadOnly(expense: ExpenseWithDetails, viewerId: string | undefined): ExpenseWithDetails {
  const waitingForViewer = computeExpenseStake(expense, viewerId).kind === 'claim'
  return {
    ...expense,
    allocation_link: null,
    ...(waitingForViewer && { participant_ids: (expense.participant_ids ?? []).filter((id) => id !== viewerId) }),
  }
}

function expandedStorageKey(tripId: string): string {
  return `expenseFeed:expandedDays:${tripId}`
}

/** Reads the per-trip manual expand/collapse overrides. Falls back to "no overrides" on any storage error (private browsing, quota, SSR) -- this is a display nicety, never worth breaking the feed over. */
function loadExpandedOverrides(tripId: string): Record<string, boolean> {
  try {
    const raw = window.sessionStorage.getItem(expandedStorageKey(tripId))
    return raw ? JSON.parse(raw) : {}
  } catch {
    return {}
  }
}

function dayHeaderLabel(date: string, tripStartDate: string, tripEndDate: string): string {
  const dateLabel = formatDay(date, { year: true })
  const kind = classifyDayLabel(date, tripStartDate, tripEndDate)
  if (kind === 'pre-trip') return `Before the trip · ${dateLabel}`
  if (kind === 'post-trip') return `After the trip · ${dateLabel}`
  return dateLabel
}

/**
 * Day-grouped expense feed (UX_REDESIGN.md Part 4 "Money: balance-first, no
 * inner tabs" #3): the list-rendering half of the legacy ExpensesTab, split
 * out into an importable piece so MoneySpace can reuse it verbatim instead
 * of re-implementing day-grouping/card rendering. `ExpensesTab` itself now
 * renders through this component too (see ExpensesTab.tsx), so there is one
 * source of truth for "how an expense card looks in a day-grouped list".
 *
 * Day headers carry a summary (plan point 4: "Tue 30 Dec · 5 expenses ·
 * £340") and double as a collapse toggle. Days before today default
 * collapsed (sessionStorage-persisted per trip, so a session-long browse
 * doesn't keep re-collapsing what the user opened); today and future days
 * default expanded. Pre-trip/post-trip groups (deposits, refunds -- see
 * UX_REDESIGN.md Part 3 calendar edge case #6) get the same treatment with
 * a label prefix instead of a separate section.
 */
export function ExpenseFeed({
  grouped,
  participantsByUserId,
  baseCurrency,
  currentUserId,
  tripId,
  tripStartDate,
  tripEndDate,
  onEdit,
  onOpenClaim,
  editDisabled,
  onAddExpense,
  canManage = false,
}: ExpenseFeedProps) {
  const [overrides, setOverrides] = useState<Record<string, boolean>>(() => loadExpandedOverrides(tripId))
  const today = useTodayLocal()

  const isExpanded = useCallback((date: string) => (date in overrides ? overrides[date] : !isPastDate(date, today)), [overrides, today])

  const toggleDay = (date: string) => {
    setOverrides((prev) => {
      const next = { ...prev, [date]: !isExpanded(date) }
      try {
        window.sessionStorage.setItem(expandedStorageKey(tripId), JSON.stringify(next))
      } catch {
        // Best-effort persistence only -- never let storage failures break toggling.
      }
      return next
    })
  }

  if (grouped.length === 0) {
    return (
      <EmptyState
        icon={<NoExpenses className="w-32 h-24 text-[var(--text-muted)]" />}
        title="No expenses yet"
        description="Add the first expense for this trip to start tracking who owes what."
        action={
          onAddExpense ? (
            <button
              type="button"
              onClick={onAddExpense}
              disabled={editDisabled}
              className="inline-flex items-center justify-center rounded-[var(--radius-md)] bg-accent-600 hover:bg-accent-700 text-white font-medium text-[0.9375rem] px-4 h-11 press-scale disabled:opacity-50"
            >
              Add expense
            </button>
          ) : undefined
        }
      />
    )
  }

  return (
    <div className="space-y-6">
      {grouped.map(({ date, expenses: dayExpenses, settlements: daySettlements }) => {
        const summary = computeDayGroupSummary(dayExpenses, baseCurrency)
        const expanded = isExpanded(date)
        // Header copy stays spending-first ("2 expenses · £340"); transfers
        // are appended as a count only ("· 3 payments") -- they move money
        // between people, not the group's spend, so they never inflate the
        // day total. Payment-only days (e.g. pre-trip pre-payments) drop the
        // "0 expenses" noise entirely.
        const expensePart =
          summary.count > 0 || daySettlements.length === 0
            ? `${summary.count} expense${summary.count === 1 ? '' : 's'} · ${formatMoneyMinor(summary.totalMinor, summary.currency)}`
            : null
        const paymentPart = daySettlements.length > 0 ? `${daySettlements.length} payment${daySettlements.length === 1 ? '' : 's'}` : null
        return (
          <div key={date}>
            <h3 className="mb-2">
              <button
                type="button"
                onClick={() => toggleDay(date)}
                aria-expanded={expanded}
                className="w-full flex items-center justify-between gap-2 text-left press-scale"
              >
                <span className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)] truncate">
                  {dayHeaderLabel(date, tripStartDate, tripEndDate)}
                  {expensePart && <> · {expensePart}</>}
                  {paymentPart && <> · 💸 {paymentPart}</>}
                  {summary.hasMissingRate && <span className="text-[var(--text-danger)] normal-case font-normal"> · missing FX rate</span>}
                </span>
                <span className="text-[var(--text-muted)] text-[11px] shrink-0" aria-hidden="true">
                  {expanded ? '▲' : '▼'}
                </span>
              </button>
            </h3>

            {expanded && (
              <div className="space-y-2 stagger-list">
                {dayExpenses.length > 0 && (
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">Expenses</p>
                )}
                {dayExpenses.map((expense) => (
                  <div key={expense.id} className="stagger-item">
                    <ExpenseCard
                      expense={editDisabled ? asReadOnly(expense, currentUserId) : expense}
                      participantsByUserId={participantsByUserId}
                      baseCurrency={baseCurrency}
                      currentUserId={currentUserId}
                      onEdit={() => onEdit(expense)}
                      onOpenClaim={onOpenClaim}
                      editDisabled={editDisabled}
                    />
                    {editDisabled && expense.allocation_link && (
                      <Button variant="ghost" size="sm" onClick={() => onOpenClaim(expense.allocation_link!.code)}>
                        See who had what
                      </Button>
                    )}
                  </div>
                ))}
                {daySettlements.length > 0 && (
                  <p className="pt-1 text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                    Payments between people <span className="normal-case font-normal">(not spending)</span>
                  </p>
                )}
                {daySettlements.map((settlement) => (
                  <div key={settlement.id} className="stagger-item">
                    <SettlementFeedRow
                      settlement={settlement}
                      participantsByUserId={participantsByUserId}
                      baseCurrency={baseCurrency}
                      currentUserId={currentUserId}
                      canManage={canManage}
                    />
                  </div>
                ))}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}
