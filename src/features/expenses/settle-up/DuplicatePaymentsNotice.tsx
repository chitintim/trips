import { deviceZone, formatDateTime } from '../../../lib/time'
import { useState } from 'react'
import { Card, Button, CheckGroup, CheckRow, Modal, Note, useToast } from '../../../components/ui'
import { MetaText } from '../../../components/ui/MetaText'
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
  /** The pairs whose question the reader is being asked on a card above. */
  askedAbove?: ReadonlySet<string>
}

const maybeTwoLine = (payer: string) => `These are probably two separate payments: the second was asked for after the first was written down. Check with ${payer} before taking one off.`

const STATUS_LABELS: Record<string, string> = { marked_paid: 'not confirmed yet', confirmed: 'received' }

function formatDate(iso: string | null | undefined): string {
  return iso ? `${formatDateTime(iso, deviceZone())} (your time)` : 'unknown date'
}

import { countWord } from '../../../lib/todos/copy'
import { friendlyMessage } from '../../../lib/errors/friendlyError'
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
export function DuplicatePaymentsNotice({ groups, canRemove, tripId, baseCurrency, nameOf, viewerId, shortNameOf = nameOf, askedAbove }: DuplicatePaymentsNoticeProps) {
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

  // the confirm step speaks of however many there are (triage A2)
  const count = confirming?.group.rows.length ?? 2
  const others = count === 2 ? 'The other one stays.' : `The other ${countWord(count - 1)} stay.`
  const times = count === 2 ? 'twice' : `${countWord(count)} times`
  const keepThem = count === 2 ? 'both' : `all ${countWord(count)}`

  const handleRemove = () => {
    if (!confirming || !confirmRow || deleteSettlement.isPending) return
    deleteSettlement.mutate(confirmRow.id, {
      onSuccess: () => {
        showToast({ type: 'success', message: 'Taken off' })
        setConfirming(null)
      },
      onError: (err) =>
        showToast({ type: 'error', message: "Couldn't take it off", description: friendlyMessage(err) }),
    })
  }

  return (
    <Card className="space-y-4" id="duplicate-payments" tabIndex={-1}>
      <h3 className="text-body font-semibold text-[var(--text-primary)]">Is this one payment or {countWord(Math.max(...groups.map((g) => g.rows.length)))}?</h3>

      {groups.map((g) => {
        const removableRows = g.rows.filter((r) => removable(g, r))
        // Earliest removable row by default (rows are oldest first); the organiser can pick the other.
        const selectedId = chosen[g.key] ?? removableRows[0]?.id ?? ''
        const counted = countedOnceLine(g, baseCurrency, viewerId, shortNameOf)
        const heading = <MetaText parts={[`${nameOf(g.from)} ${g.rows.some((r) => r.status === 'marked_paid') ? 'sent' : 'paid'} ${nameOf(g.to)}`, formatMoney(g.amount, g.currency)]} />
        const several = g.rows.length > 2
        const all = several ? 'them all' : 'both'
        // said to the person receiving it in their own words, never by their own name
        const ifMore = g.to !== viewerId ? `${shortNameOf(g.to)} can confirm ${all}` : askedAbove?.has(g.key) ? `confirm ${all} above` : `keep ${all}`
        const rows = g.rows.map((r) => ({ r, when: `Recorded ${formatDate(r.created_at)}`, status: STATUS_LABELS[r.status] ?? r.status }))
        return (
          <div key={g.key} className="space-y-2" data-testid="duplicate-payment-group">
            {canRemove && removableRows.length > 0 ? (
              <CheckGroup legend={heading}>
                {rows.map(({ r, when, status }) => (
                  <CheckRow key={r.id} type="radio" name={`dup-${g.key}`} disabled={!removable(g, r)} checked={selectedId === r.id} onChange={() => setChosen((c) => ({ ...c, [g.key]: r.id }))} title={when} hint={status} />
                ))}
              </CheckGroup>
            ) : (
              <>
                <p className="break-words text-body font-medium text-[var(--text-primary)]">{heading}</p>
                <ul className="space-y-2">
                  {rows.map(({ r, when, status }) => (
                    <li key={r.id} className="text-meta text-[var(--text-secondary)]">
                      <MetaText parts={[when, status]} />
                    </li>
                  ))}
                </ul>
              </>
            )}
            <Note>
              {canRemove
                ? `These look the same. If it was one payment, take the extra ${several ? 'ones' : 'one'} off here. If it was ${countWord(g.rows.length)}, ${ifMore}.`
                : `These look the same. If it was one payment, an organiser can take the extra ${several ? 'ones' : 'one'} off. If it was ${countWord(g.rows.length)}, ${ifMore}.`}
            </Note>
            {counted && <Note>{counted}</Note>}
            {maybeTwo(g) && <Note tone="warn">{maybeTwoLine(shortNameOf(g.from))}</Note>}
            {canRemove && removableRows.length > 0 && (
              <Button variant="secondary" size="sm" onClick={() => setConfirming({ group: g, rowId: selectedId })}>
                Take one off
              </Button>
            )}
          </div>
        )
      })}

      <Modal isOpen={!!confirming && !!confirmRow} onClose={() => !deleteSettlement.isPending && setConfirming(null)} title="Take this one off?" size="sm">
        {confirming && confirmRow && (
          <div className="space-y-4">
            <p className="text-body text-[var(--text-secondary)]">
              {shortNameOf(confirming.group.from)} to {shortNameOf(confirming.group.to)}, {formatMoney(confirming.group.amount, confirming.group.currency)}, written down{' '}
              {formatDate(confirmRow.created_at)}. {others} This can&apos;t be undone.
            </p>
            <p className="text-body text-[var(--text-secondary)]">If {shortNameOf(confirming.group.from)} really paid {times}, keep {keepThem}.</p>
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" className="flex-1" onClick={() => setConfirming(null)} disabled={deleteSettlement.isPending}>
                Keep {keepThem}
              </Button>
              <Button variant="danger" className="flex-1" onClick={handleRemove} isLoading={deleteSettlement.isPending} disabled={deleteSettlement.isPending}>
                Take it off
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </Card>
  )
}
