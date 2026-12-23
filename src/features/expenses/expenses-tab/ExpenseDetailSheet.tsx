import { useState } from 'react'
import { Icon, Modal, Row } from '../../../components/ui'
import { formatDay } from '../../../lib/time'
import { formatMoney } from '../lib/formatMoney'
import { categoryIcon, categoryLabel } from '../lib/categoryStyle'
import { ReceiptLightbox } from '../components/ReceiptLightbox'
import { ReceiptRow } from '../components/ReceiptPreview'
import type { ExpenseWithDetails } from '../../../lib/queries/useExpenses'
import type { ParticipantWithUser } from '../../../lib/queries/useTrip'

export interface ExpenseDetailSheetProps {
  expense: ExpenseWithDetails | null
  participantsByUserId: Record<string, ParticipantWithUser>
  baseCurrency: string
  currentUserId: string | undefined
  onClose: () => void
}

/** An expense that cannot be changed (balances frozen, trip archived), to read: the amount, who paid, the shares and the receipt. */
export function ExpenseDetailSheet({ expense, participantsByUserId, baseCurrency, currentUserId, onClose }: ExpenseDetailSheetProps) {
  const [showReceipt, setShowReceipt] = useState(false)
  if (!expense) return null
  const nameOf = (id: string) => (id === currentUserId ? 'You' : participantsByUserId[id]?.user.full_name || participantsByUserId[id]?.user.email || 'Someone')
  return (
    <Modal isOpen onClose={onClose} title="Expense" size="md">
      <div className="space-y-4">
        <div>
          <p className="break-words text-heading text-[var(--text-primary)]">{expense.description}</p>
          <p className="text-title tabular-nums text-[var(--text-primary)]">{formatMoney(expense.amount, expense.currency)}</p>
          {expense.currency !== baseCurrency && expense.base_currency_amount != null && (
            <p className="text-meta text-[var(--text-muted)]">≈{formatMoney(expense.base_currency_amount, baseCurrency)}{expense.rate_source === 'manual' ? ' · manual rate' : ''}</p>
          )}
          {expense.vendor_name && <p className="break-words text-meta text-[var(--text-muted)]">{expense.vendor_name}</p>}
        </div>
        <div className="-mx-4">
          <Row leading={<Icon name="people" />} title={`Paid by ${expense.paid_by === currentUserId ? 'you' : nameOf(expense.paid_by)}`} />
          <Row leading={<Icon name="plan" />} title={formatDay(expense.payment_date, { year: true })} />
          <Row leading={<Icon name={categoryIcon(expense.category)} />} title={categoryLabel(expense.category)} />
          {expense.splits.map((s) => (
            <Row key={s.user_id} leading={<Icon name="person" />} title={nameOf(s.user_id)} trailing={formatMoney(s.amount, expense.currency)} />
          ))}
          {expense.receipt_url && <ReceiptRow path={expense.receipt_url} onClick={() => setShowReceipt(true)} />}
        </div>
      </div>
      {showReceipt && expense.receipt_url && <ReceiptLightbox path={expense.receipt_url} title={expense.description} onClose={() => setShowReceipt(false)} />}
    </Modal>
  )
}
