import { Icon, Row } from '../../../components/ui'
import { formatMoney, formatMoneyMinor } from '../lib/formatMoney'
import { displayNames } from '../claims/claimNames'
import { toMinorUnits } from '../../../lib/money'
import { expenseParts, partText } from '../lib/expenseParts'
import { categoryIcon, categoryLabel } from '../lib/categoryStyle'
import { computeExpenseStake } from '../lib/expenseRowInsights'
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
 * One expense in the Money list: category, title, who paid and your part, and the total (what was paid first, the trip's
 * currency under it). The row opens the expense; a receipt with a claim link opens Who had what, which is its screen.
 */
export function ExpenseRow({ expense, participantsByUserId, baseCurrency, currentUserId, locked, onOpen, onOpenClaim }: ExpenseRowProps) {
  const itemized = isItemizedExpense(expense)
  const isPayer = expense.paid_by === currentUserId
  // First names, told apart where two people on the trip share one.
  const names = displayNames(Object.values(participantsByUserId).map((p) => ({ id: p.user_id, fullName: p.user.full_name })))
  const paid = isPayer ? 'You paid' : `${names.get(expense.paid_by)?.label ?? 'Someone'} paid`
  const toClaim = !locked && computeExpenseStake(expense, currentUserId).kind === 'claim'
  const { parts, notPickedMinor } = expenseParts(expense, baseCurrency)
  const mine = parts.find((p) => p.userId === currentUserId)
  const onItems = itemized ? expense.line_items.reduce((sum, l) => sum + toMinorUnits(l.total_amount, expense.currency), 0) : 0

  let meta: string
  if (toClaim) meta = `${paid} · what did you have?`
  else if (mine) meta = `${paid} · your part ${partText(mine, expense.currency, baseCurrency)}`
  else if (itemized && expense.claims.length === 0) meta = `${paid} · nobody has picked yet`
  else meta = `${paid} · ${isPayer ? 'none of it is yours' : "you're not in this"}`
  if (!toClaim && expense.claims.length > 0 && notPickedMinor > 0) meta += ` · ${formatMoneyMinor(onItems - notPickedMinor, expense.currency)} of ${formatMoneyMinor(onItems, expense.currency)} picked`
  // the row's total can be more than the items come to (service, rounding): said, or the two totals on one row disagree (triage F7)
  const onNoItem = toMinorUnits(expense.amount, expense.currency) - onItems
  if (!toClaim && expense.claims.length > 0 && notPickedMinor > 0 && onNoItem > 0) meta += ` · ${formatMoneyMinor(onNoItem, expense.currency)} on no item`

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
