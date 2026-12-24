import { deviceZone, formatDateTime } from '../../../lib/time'
import { useState } from 'react'
import { Card, Button, Modal, useToast } from '../../../components/ui'
import { useRemoveDuplicateSettlement } from '../../../lib/queries/useSettlements'
import { isRecordedByHand } from '../../../lib/queries/useRecordPayment'
import { formatMoney } from '../lib/formatMoney'
import type { DuplicatePaymentGroup } from './settleUpLogic'
import { canRemoveAsDuplicate } from './settlementFreeze'
import { countedOnceLine } from './countedOnce'

export interface DuplicatePaymentsNoticeProps {
  groups: DuplicatePaymentGroup[]
  /** Organizers (and the trip creator / site admin) get the Remove action; everyone else just sees the notice. */
  canRemove: boolean
  tripId: string
  /** The trip's base currency (settlements with no currency are in it). */
  baseCurrency: string
  nameOf: (userId: string) => string
  viewerId?: string
  /** First names, for the sentence that says one of the two is counted. */
  shortNameOf?: (userId: string) => string
}

export const MAYBE_TWO = 'One was recorded before the other was listed to pay, so these are probably two separate payments. Check before removing either.'

const STATUS_LABELS: Record<string, string> = { marked_paid: 'marked paid', confirmed: 'confirmed' }

function formatDate(iso: string | null | undefined): string {
  return iso ? `${formatDateTime(iso, deviceZone())} (your time)` : 'unknown date'
}

/**
 * Read-only detection of payments that look recorded twice (same pair, amount
 * and currency, both past 'suggested'), with an organizer-only action that
 * deletes exactly ONE chosen row after an explicit confirm. Nothing is ever
 * removed automatically: two genuine identical payments are possible.
 *
 * Removal goes through remove_duplicate_settlement (organizer, trip creator
 * or admin; the server re-proves the duplicate and refuses confirmed rows),
 * or a direct delete before that migration is applied. Confirmed payments are
 * never offered for removal here. Errors are shown as-is.
 * The settlements query is invalidated on success, which refreshes Settle up,
 * the Money header and the "Confirm X paid you" to-dos together.
 */
export function DuplicatePaymentsNotice({ groups, canRemove, tripId, baseCurrency, nameOf, viewerId, shortNameOf = nameOf }: DuplicatePaymentsNoticeProps) {
  const { showToast } = useToast()
  const deleteSettlement = useRemoveDuplicateSettlement(tripId)
  // Chosen row per group key; default is the earlier one (rows are oldest first).
  const [chosen, setChosen] = useState<Record<string, string>>({})
  const [confirming, setConfirming] = useState<{ group: DuplicatePaymentGroup; rowId: string } | null>(null)

  if (groups.length === 0) return null

  // Only a non-confirmed row that another non-suggested row proves a repeat of can go.
  const allRows = groups.flatMap((g) => g.rows)
  const removable = (g: DuplicatePaymentGroup, r: DuplicatePaymentGroup['rows'][number]) => canRemoveAsDuplicate(r, allRows, baseCurrency) && g.rows.length > 1

  /** One written down by hand, then a listed payment made after it: the list was worked out with the first already taken off. */
  const maybeTwo = (g: DuplicatePaymentGroup) => g.rows.some((r, i) => isRecordedByHand(r) && g.rows.slice(i + 1).some((later) => !isRecordedByHand(later)))

  const confirmRow = confirming ? confirming.group.rows.find((r) => r.id === confirming.rowId) : undefined

  const handleRemove = () => {
    if (!confirming || !confirmRow || deleteSettlement.isPending) return
    deleteSettlement.mutate(confirmRow.id, {
      onSuccess: () => {
        showToast({ type: 'success', message: 'Duplicate payment removed' })
        setConfirming(null)
      },
      onError: (err) =>
        showToast({ type: 'error', message: "Couldn't remove the duplicate", description: err instanceof Error ? err.message : undefined }),
    })
  }

  return (
    <Card className="space-y-4" id="duplicate-payments" tabIndex={-1}>
      <div>
        <h3 className="text-body font-semibold text-[var(--text-primary)]">These look like the same payment recorded twice</h3>
        <p className="text-meta text-[var(--text-muted)]">
          {canRemove
            ? 'Nothing is changed automatically. If it really is a repeat, an organiser can remove one of the two. Freezing is paused until this is sorted out.'
            : 'Nothing is changed automatically. An organiser can remove one if it is a repeat. Freezing is paused until then.'}
        </p>
      </div>

      {groups.map((g) => {
        const removableRows = g.rows.filter((r) => removable(g, r))
        // Earliest removable row by default (rows are oldest first); the organiser can pick the other.
        const selectedId = chosen[g.key] ?? removableRows[0]?.id ?? ''
        const counted = countedOnceLine(g, baseCurrency, viewerId, shortNameOf)
        return (
          <div key={g.key} className="space-y-2" data-testid="duplicate-payment-group">
            <p className="break-words text-body font-medium text-[var(--text-primary)]">
              {nameOf(g.from)} paid {nameOf(g.to)} · {formatMoney(g.amount, g.currency)}
            </p>
            {counted && <p className="text-meta text-[var(--text-secondary)]">{counted}</p>}
            {maybeTwo(g) && <p className="text-meta text-[var(--text-warn)]">{MAYBE_TWO}</p>}
            <ul className="space-y-2">
              {g.rows.map((r) => (
                <li key={r.id}>
                  <label className="flex min-h-11 items-center gap-3 text-meta text-[var(--text-secondary)]">
                    {canRemove && removableRows.length > 0 && (
                      <input
                        type="radio"
                        className="h-6 w-6 shrink-0 accent-[var(--action)]"
                        name={`dup-${g.key}`}
                        disabled={!removable(g, r)}
                        checked={selectedId === r.id}
                        onChange={() => setChosen((c) => ({ ...c, [g.key]: r.id }))}
                        aria-label={`Select the row recorded ${formatDate(r.created_at)}`}
                      />
                    )}
                    <span>
                      Recorded {formatDate(r.created_at)} · {STATUS_LABELS[r.status] ?? r.status}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
            {canRemove && removableRows.length > 0 && (
              <Button variant="secondary" size="sm" onClick={() => setConfirming({ group: g, rowId: selectedId })}>
                Remove duplicate
              </Button>
            )}
          </div>
        )
      })}

      <Modal isOpen={!!confirming && !!confirmRow} onClose={() => !deleteSettlement.isPending && setConfirming(null)} title="Remove this payment?" size="sm">
        {confirming && confirmRow && (
          <div className="space-y-4">
            <p className="text-body text-[var(--text-secondary)]">
              This permanently deletes ONE payment record: {nameOf(confirming.group.from)} to {nameOf(confirming.group.to)},{' '}
              {formatMoney(confirming.group.amount, confirming.group.currency)}, {STATUS_LABELS[confirmRow.status] ?? confirmRow.status},
              recorded {formatDate(confirmRow.created_at)}. The other record is kept. This cannot be undone.
            </p>
            <p className="text-body text-[var(--text-secondary)]">
              Two genuine payments of the same amount made within a day look identical here. Check with {nameOf(confirming.group.from)} before
              removing one. You can choose which of the two to remove; the earlier one is preselected.
            </p>
            <div className="flex gap-2">
              <Button variant="secondary" fullWidth onClick={() => setConfirming(null)} disabled={deleteSettlement.isPending}>
                Keep both
              </Button>
              <Button variant="danger" fullWidth onClick={handleRemove} isLoading={deleteSettlement.isPending} disabled={deleteSettlement.isPending}>
                Remove this one
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </Card>
  )
}
