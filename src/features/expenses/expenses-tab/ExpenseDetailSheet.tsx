import { useState } from 'react'
import { Button, Icon, Modal, Row, SheetFooter } from '../../../components/ui'
import { ShareMessageSheet } from '../../../components/ui/ShareMessageSheet'
import { useExpenseHistory } from '../../../lib/queries/useExpenseUndo'
import { expensePath, tripLink } from '../../../lib/share/tripLinks'
import { formatDateShort, formatDay, todayInZone, tripZone } from '../../../lib/time'
import { formatMoney, formatMoneyMinor } from '../lib/formatMoney'
import { categoryIcon, categoryLabel } from '../lib/categoryStyle'
import { askMessage, expenseParts, partText, rateLine, splitWords } from '../lib/expenseParts'
import { ReceiptLightbox } from '../components/ReceiptLightbox'
import { ReceiptRow } from '../components/ReceiptPreview'
import { ExpenseHistoryNote } from '../editor/ExpenseHistoryNote'
import { isItemizedExpense } from '../types'
import { useTripSecrets } from '../../../lib/queries/useTripSecrets'
import type { ExpenseWithDetails } from '../../../lib/queries/useExpenses'
import type { ParticipantWithUser } from '../../../lib/queries/useTrip'
import type { Trip } from '../../../types'

export interface ExpenseDetailSheetProps {
  /** The expense as it is now; undefined when the list no longer (or does not) hold it. */
  expense: ExpenseWithDetails | undefined
  /** The list is being read again, so a missing expense is not yet a fact. */
  checking?: boolean
  trip: Trip
  participantsByUserId: Record<string, ParticipantWithUser>
  currentUserId: string | undefined
  onClose: () => void
  /** Left out when the money cannot be changed (frozen, archived). */
  onEdit?: () => void | Promise<void>
  onOpenClaim: (code: string) => void
}

/**
 * One expense, to read: what it was, what my part is, everybody's part, the receipt and who added it. "Edit" opens the form;
 * "Something wrong?" writes a message to whoever can put it right. It draws what the list holds, so somebody else's change shows.
 */
export function ExpenseDetailSheet({ expense, checking, trip, participantsByUserId, currentUserId, onClose, onEdit, onOpenClaim }: ExpenseDetailSheetProps) {
  const [showReceipt, setShowReceipt] = useState(false)
  const [asking, setAsking] = useState<string | null>(null)
  const [seen, setSeen] = useState(false)
  if (expense && !seen) setSeen(true)

  if (!expense) {
    return (
      <Modal isOpen onClose={onClose} title="Expense" size="md">
        <p className="text-body text-[var(--text-secondary)]" role="status">
          {checking ? 'Loading…' : seen ? 'This expense has been deleted.' : "That expense isn't there any more."}
        </p>
      </Modal>
    )
  }

  return (
    <ExpenseBody
      {...{ expense, trip, participantsByUserId, currentUserId, onClose, onEdit, onOpenClaim, showReceipt, setShowReceipt, asking, setAsking }}
    />
  )
}

type BodyProps = Omit<ExpenseDetailSheetProps, 'expense' | 'checking'> & {
  expense: ExpenseWithDetails
  showReceipt: boolean
  setShowReceipt: (v: boolean) => void
  asking: string | null
  setAsking: (message: string | null) => void
}

function ExpenseBody({ expense, trip, participantsByUserId, currentUserId, onClose, onEdit, onOpenClaim, showReceipt, setShowReceipt, asking, setAsking }: BodyProps) {
  const { data: history = [] } = useExpenseHistory(trip.id, expense.id)
  const secrets = useTripSecrets(trip.id)
  const base = trip.base_currency
  const nameOf = (id: string) => participantsByUserId[id]?.user.full_name || 'Someone'
  const { parts, notPickedMinor, onNoItemMinor } = expenseParts(expense, base)
  const itemized = isItemizedExpense(expense)
  const isPayer = expense.paid_by === currentUserId
  const mine = parts.find((p) => p.userId === currentUserId)
  const tagged = itemized && !!currentUserId && !!expense.participant_ids?.includes(currentUserId)
  const myText = mine ? partText(mine, expense.currency, base) : null
  const own = (minor: number) => formatMoneyMinor(minor, expense.currency)

  const created = history.find((h) => h.action === 'create')
  const addedOn = formatDateShort(todayInZone(new Date(created?.at ?? expense.created_at), tripZone(trip)))
  const added = created?.actor ? `Added by ${nameOf(created.actor)}, ${addedOn}` : `Added ${addedOn}`
  const rate = rateLine(expense, base)
  const code = itemized ? expense.allocation_link?.code : undefined

  const ask = () => {
    // The payer can put it right; if that is me, whoever added it.
    const to = [expense.paid_by, created?.actor].find((id) => id && id !== currentUserId)
    const first = to ? nameOf(to).split(' ')[0] : null
    const link = tripLink(trip.id) + expensePath(trip.id, expense.id).slice(trip.id.length + 1)
    setAsking(askMessage({ to: first, expense, myPart: myText, link }))
  }

  return (
    <Modal isOpen onClose={onClose} title="Expense" size="md">
      <div className="space-y-4">
        <div>
          <p className="break-words text-heading text-[var(--text-primary)]">{expense.description}</p>
          <p className="text-body tabular-nums text-[var(--text-primary)]">{formatMoney(expense.amount, expense.currency)}</p>
          {rate && <p className="text-meta tabular-nums text-[var(--text-muted)]">{rate}</p>}
          {expense.vendor_name && <p className="break-words text-meta text-[var(--text-muted)]">{expense.vendor_name}</p>}
        </div>
        <div>
          <p className="break-words text-title tabular-nums text-[var(--text-primary)]">
            Your part: {myText ?? (tagged ? 'not picked yet' : 'nothing')}
          </p>
          <p className="text-meta text-[var(--text-secondary)]">{splitWords(expense)}</p>
          {isPayer && notPickedMinor > 0 && (
            <p className="text-meta text-[var(--text-secondary)]">{own(notPickedMinor)} more that nobody has claimed yet counts as yours for now.</p>
          )}
        </div>
        <div className="-mx-[16px]">
          <Row leading={<Icon name="people" />} title={`Paid by ${isPayer ? 'you' : nameOf(expense.paid_by)}`} />
          <Row leading={<Icon name="plan" />} title={formatDay(expense.payment_date, { year: true })} />
          <Row leading={<Icon name={categoryIcon(expense.category)} />} title={categoryLabel(expense.category)} />
          {code && <Row leading={<Icon name="receipt" />} title="Who had what" onClick={() => onOpenClaim(code)} />}
          {parts.map((p) => (
            <Row
              key={p.userId}
              leading={<Icon name="person" />}
              title={p.userId === currentUserId ? 'You' : nameOf(p.userId)}
              trailing={
                <>
                  <span className="block whitespace-nowrap">{own(p.ownMinor)}</span>
                  {expense.currency !== base && p.baseMinor != null && (
                    <span className="block whitespace-nowrap text-meta font-normal text-[var(--text-muted)]">{formatMoneyMinor(p.baseMinor, base)}</span>
                  )}
                </>
              }
            />
          ))}
          {notPickedMinor > 0 && <Row leading={<Icon name="question" />} title="Not picked yet" trailing={own(notPickedMinor)} />}
          {itemized && onNoItemMinor > 0 && <Row leading={<Icon name="question" />} title="Service or rounding, on no item" trailing={own(onNoItemMinor)} />}
          {expense.receipt_url && <ReceiptRow path={expense.receipt_url} onClick={() => setShowReceipt(true)} />}
          <div className="row-line">
            <Row title={<span className="text-meta font-normal text-[var(--text-muted)]">{added}</span>} />
          </div>
          <ExpenseHistoryNote tripId={trip.id} expenseId={expense.id} currency={expense.currency} tripTimeZone={trip.time_zone} nameOf={nameOf} />
        </div>
      </div>
      <SheetFooter>
        <div className="flex flex-wrap gap-2">
          {onEdit && (
            <Button write variant="secondary" className="flex-1" onClick={onEdit}>
              Edit
            </Button>
          )}
          <Button variant="quiet" className="flex-1 whitespace-nowrap" onClick={ask}>
            Something wrong?
          </Button>
        </div>
      </SheetFooter>
      {showReceipt && expense.receipt_url && <ReceiptLightbox path={expense.receipt_url} title={expense.description} onClose={() => setShowReceipt(false)} />}
      {asking && <ShareMessageSheet key={expense.id} title="Ask about this expense" message={asking} secrets={secrets} onClose={() => setAsking(null)} />}
    </Modal>
  )
}
