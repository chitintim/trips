import { useState } from 'react'
import { Button, Chip, Modal, OptionCard, Spinner, useToast } from '../../../components/ui'
import { useAuth } from '../../../hooks/useAuth'
import { useLeftoversPreview, useShareLeftovers } from '../../../lib/queries/useExpenses'
import type { LeftoverMode } from '../../../lib/queries/useExpenses'
import type { ParticipantWithUser } from '../../../lib/queries/useTrip'
import type { Expense } from '../../../types'
import { formatMoneyMinor } from '../lib/formatMoney'
import { MetaText } from '../../../components/ui/MetaText'
import { labelOfUser, type peopleOnReceipt } from './claimPeople'
import { useReceiptPeople } from './useReceiptPeople'
import { CHOICE_PERSON, coverChoiceLabel } from '../settle-up/unclaimedReceipts'
import { friendlyMessage } from '../../../lib/errors/friendlyError'

export interface LeftoversSheetProps {
  isOpen: boolean
  onClose: () => void
  expense: Expense
  participants: ParticipantWithUser[]
  /** Unclaimed value of the receipt, minor units. */
  unclaimedMinor: number
  /** Called after the leftovers were placed. */
  onShared?: () => void
}

const RULE_EVERYONE =
  'Shared equally between everyone on the receipt. No one is charged more than an even share of the bill while others are below it.'

/**
 * For the payer / people who manage the trip, when a receipt has value nobody
 * is paying for. Three honest choices; nothing is placed until they confirm,
 * and "Share between everyone" shows the server's own preview first.
 */
export function LeftoversSheet({ isOpen, onClose, expense, participants, unclaimedMinor, onShared }: LeftoversSheetProps) {
  const { user } = useAuth()
  const { showToast } = useToast()
  const share = useShareLeftovers()
  const [choice, setChoice] = useState<LeftoverMode | null>(null)
  const [personId, setPersonId] = useState<string | null>(null)
  const currency = expense.currency
  const people = useReceiptPeople(expense, participants)
  const payerName = expense.paid_by === user?.id ? 'You' : labelOfUser(expense.paid_by, people, participants)
  const amount = formatMoneyMinor(unclaimedMinor, currency)

  const previewArgs = isOpen && (choice === 'everyone' || (choice === 'person' && personId)) ? { expenseId: expense.id, mode: choice, userId: personId, currency } : null
  const preview = useLeftoversPreview(previewArgs)

  const confirm = async () => {
    if (!choice) return
    try {
      await share.mutateAsync({ expenseId: expense.id, mode: choice, userId: choice === 'person' ? personId : null, currency })
      showToast({
        type: 'success',
        message: choice === 'everyone' ? `${amount} shared between everyone on the receipt` : choice === 'payer' ? `${payerName === 'You' ? "You're" : `${payerName} is`} covering ${amount}` : `${amount} given to ${labelOfUser(personId, people, participants)}`,
      })
      onShared?.()
      onClose()
    } catch (err) {
      showToast({ type: 'error', message: "Couldn't place the leftovers", description: friendlyMessage(err) })
    }
  }

  const canConfirm = choice === 'everyone' || choice === 'payer' || (choice === 'person' && !!personId)
  const confirmLabel =
    choice === 'everyone' ? 'Share between everyone' : choice === 'payer' ? (coverChoiceLabel(user?.id, expense.paid_by, payerName)) : choice === 'person' && personId ? `Give to ${labelOfUser(personId, people, participants)}` : 'Choose one'

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={`Who pays for the other ${amount}?`}>
      <div className="space-y-4">
        <p className="text-body text-[var(--text-secondary)]">
          Nobody has picked it on {expense.vendor_name || expense.description}, so it counts as {payerName === 'You' ? 'yours' : `${payerName}'s`} for now.
        </p>

        <div id="leftover-ways" role="radiogroup" aria-label="Who pays the rest" className="space-y-2 rounded-control">
          <OptionCard kind="one" selected={choice === 'everyone'} onClick={() => setChoice('everyone')} title="Share between everyone on the receipt (recommended)" meta={`${people.length} ${people.length === 1 ? 'person' : 'people'}`} />
          <OptionCard kind="one" selected={choice === 'person'} onClick={() => setChoice('person')} title={CHOICE_PERSON} meta="All of it goes to one person" />
          <OptionCard kind="one" selected={choice === 'payer'} onClick={() => setChoice('payer')} title={coverChoiceLabel(user?.id, expense.paid_by, payerName)} meta={payerName === 'You' ? 'You pay it. Nobody else is charged.' : `${payerName} pays it. Nobody else is charged.`} />
        </div>

        {choice === 'person' && (
          <div id="leftover-person" className="flex flex-wrap gap-2 rounded-control" role="group" aria-label="Give the rest to">
            {people.map((p) => (
              <Chip key={p.id} selected={personId === p.id} aria-label={p.fullName} title={p.fullName} onClick={() => setPersonId(p.id)} className="min-h-11 max-w-full break-words text-left">
                {p.label}
              </Chip>
            ))}
          </div>
        )}

        {previewArgs && <LeftoverPreviewBox preview={preview} people={people} participants={participants} currency={currency} showRule={choice === 'everyone'} />}

        <div className="flex flex-wrap gap-2 justify-end">
          <Button variant="quiet" onClick={onClose}>
            Not now
          </Button>
          <Button
            variant="primary"
            onClick={confirm}
            disabled={!!previewArgs && preview.isLoading}
            missing={canConfirm ? null : choice === 'person' ? { text: 'Choose who gets it.', field: 'leftover-person' } : { text: 'Choose who pays it.', field: 'leftover-ways' }}
            isLoading={share.isPending}
          >
            {confirmLabel}
          </Button>
        </div>
      </div>
    </Modal>
  )
}


type LeftoversPreviewQuery = Pick<ReturnType<typeof useLeftoversPreview>, 'isLoading' | 'error' | 'data'>

/** The server's own preview of who would be charged what. Shared by this sheet and "Share the rest now". */
export function LeftoverPreviewBox({
  preview,
  people,
  participants,
  currency,
  showRule,
}: {
  preview: LeftoversPreviewQuery
  people: ReturnType<typeof peopleOnReceipt>
  participants: ParticipantWithUser[]
  currency: string
  showRule: boolean
}) {
  return (
    <div className="space-y-2 rounded-control border border-[var(--border-subtle)] p-3" aria-live="polite">
      {preview.isLoading ? (
        <div className="flex items-center gap-2 text-body text-[var(--text-secondary)]">
          <Spinner size="sm" /> Working out who gets what…
        </div>
      ) : preview.error ? (
        <p className="text-body text-[var(--text-secondary)]">Couldn't work that out. {friendlyMessage(preview.error)}</p>
      ) : (
        <>
          <ul className="space-y-1">
            {(preview.data?.shares ?? [])
              .filter((s) => s.amountMinor > 0)
              .map((s) => (
                <li key={s.userId} className="flex items-baseline justify-between gap-2 text-body">
                  <span className="min-w-0 break-words text-[var(--text-primary)]">{labelOfUser(s.userId, people, participants)}</span>
                  <span className="tabular-nums text-[var(--text-primary)]">
                    <MetaText
                      parts={[
                        `+${formatMoneyMinor(s.amountMinor, currency)}`,
                        s.totalAfterMinor != null && <span className="text-meta text-[var(--text-muted)]">{formatMoneyMinor(s.totalAfterMinor, currency)} in all</span>,
                      ]}
                    />
                  </span>
                </li>
              ))}
          </ul>
          {preview.data?.leftoverUserId && (
            <p className="text-meta text-[var(--text-muted)]">All the leftovers go to {labelOfUser(preview.data.leftoverUserId, people, participants)}.</p>
          )}
          {showRule && <p className="text-meta text-[var(--text-muted)]">{RULE_EVERYONE}</p>}
        </>
      )}
    </div>
  )
}
