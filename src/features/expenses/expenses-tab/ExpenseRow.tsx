import { Icon, Row } from '../../../components/ui'
import { toMinorUnits, sumMinorUnits } from '../../../lib/money'
import { formatMoney, formatMoneyMinor } from '../lib/formatMoney'
import { categoryIcon, categoryLabel } from '../lib/categoryStyle'
import { computeExpenseStake } from '../lib/expenseRowInsights'
import { summarizeOverallProgress } from '../claims/claimMath'
import { isItemizedExpense } from '../types'
import type { ExpenseWithDetails } from '../../../lib/queries/useExpenses'
import type { ParticipantWithUser } from '../../../lib/queries/useTrip'

export interface ExpenseRowProps {
  expense: ExpenseWithDetails
  participantsByUserId: Record<string, ParticipantWithUser>
  baseCurrency: string
  currentUserId: string | undefined
  /** The money cannot be changed (frozen or archived): nothing asks the person to claim. */
  locked?: boolean
  onOpen: (expense: ExpenseWithDetails) => void
  onOpenClaim: (code: string) => void
}

/**
 * One expense in the Money list: category, title, who paid and your share, and the total (what was paid first, the trip's
 * currency under it). The row opens the expense; a receipt with a claim link opens Who had what, which is its screen.
 */
export function ExpenseRow({ expense, participantsByUserId, baseCurrency, currentUserId, locked, onOpen, onOpenClaim }: ExpenseRowProps) {
  const itemized = isItemizedExpense(expense)
  const isPayer = expense.paid_by === currentUserId
  const payer = participantsByUserId[expense.paid_by]
  const paid = isPayer ? 'You paid' : `${payer?.user.full_name || payer?.user.email || 'Someone'} paid`
  const toClaim = !locked && computeExpenseStake(expense, currentUserId).kind === 'claim'
  const mine = itemized
    ? expense.claims.filter((c) => c.user_id === currentUserId).map((c) => c.amount_owed)
    : expense.splits.filter((s) => s.user_id === currentUserId).map((s) => s.amount)
  const progress = itemized ? summarizeOverallProgress(expense.line_items, expense.claims) : null

  let meta: string
  if (toClaim) meta = `${paid} · say what you had`
  else if (mine.length > 0) meta = `${paid} · your share ${formatMoneyMinor(sumMinorUnits(mine.map((a) => toMinorUnits(a, expense.currency))), expense.currency)}`
  else if (itemized && expense.claims.length === 0) meta = `${paid} · not claimed yet`
  else meta = `${paid} · ${isPayer ? 'none of it is yours' : "you're not in this"}`
  if (!toClaim && progress && expense.claims.length > 0 && !progress.isFullyAllocated) meta += ` · ${Math.round(progress.percentClaimed)}% claimed`

  const foreign = expense.currency !== baseCurrency
  const code = expense.allocation_link?.code

  return (
    <Row
      leading={<Icon name={categoryIcon(expense.category)} label={categoryLabel(expense.category)} />}
      title={expense.description}
      meta={meta}
      metaTone={toClaim ? 'warn' : 'muted'}
      trailing={
        <>
          <span className="block whitespace-nowrap">{formatMoney(expense.amount, expense.currency)}</span>
          {foreign &&
            (expense.fx_rate == null || expense.base_currency_amount == null ? (
              <span className="block text-meta font-normal text-[var(--text-warn)]">No exchange rate</span>
            ) : (
              <span className="block whitespace-nowrap text-meta font-normal text-[var(--text-muted)]">
                ≈{formatMoney(expense.base_currency_amount, baseCurrency)}
              </span>
            ))}
        </>
      }
      chevron={false}
      onClick={() => (itemized && code ? onOpenClaim(code) : onOpen(expense))}
    />
  )
}
