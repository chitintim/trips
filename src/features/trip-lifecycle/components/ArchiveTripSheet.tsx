import { useState } from 'react'
import { Banner, Button, Modal, useToast } from '../../../components/ui'
import { friendlyMessage } from '../../../lib/errors/friendlyError'
import { formatMoneyMinor } from '../../../lib/money'
import { useExpenses } from '../../../lib/queries/useExpenses'
import { useSettlementCarryovers } from '../../../lib/queries/useSettlements'
import type { ParticipantWithUser } from '../../../lib/queries/useTrip'
import { computeBalances, settleFrozenDrift, withMoneyParticipants } from '../../expenses/lib/balances'
import { personName } from '../../people/lib/personName'
import { useSetTripArchived } from '../lib/useTripLifecycle'

interface Props {
  tripId: string
  tripName: string
  archived: boolean
  onClose: () => void
  baseCurrency?: string
  participants?: ParticipantWithUser[]
  /** Balances are frozen: leftover pennies of an already settled list are not "owed". */
  frozen?: boolean
}

/** Who still owes or is owed, from the same ledger as the Money screens. Nothing until the money has been read. */
function useOpenBalances({ tripId, baseCurrency = 'GBP', participants = [], frozen }: Props): { open: { userId: string; text: string }[]; unconfirmed: boolean } {
  const { data: money } = useExpenses(tripId)
  const { data: carryovers = [] } = useSettlementCarryovers(tripId)
  if (!money) return { open: [], unconfirmed: false }
  const ids = withMoneyParticipants(participants.map((p) => p.user_id), money.expenses, money.settlements, baseCurrency, carryovers)
  const computed = computeBalances(money.expenses, money.settlements, ids, baseCurrency, carryovers).balances
  const balances = frozen ? settleFrozenDrift(computed, money.expenses, money.settlements, baseCurrency) : computed
  const open = balances
    .filter((b) => b.netBalanceMinor !== 0)
    .map((b) => {
      const name = personName(participants.find((p) => p.user_id === b.userId)?.user, { fallback: 'Someone' })
      return { userId: b.userId, text: `${name} ${b.netBalanceMinor < 0 ? 'owes' : 'is owed'} ${formatMoneyMinor(Math.abs(b.netBalanceMinor), baseCurrency, { mode: 'exact' })}` }
    })
  // These figures leave out money that is only marked as paid, unlike the payee's own position on Money: say so.
  return { open, unconfirmed: money.settlements.some((s) => s.status === 'marked_paid') }
}

/** Confirms archiving (or unarchiving). Reversible, and says so. */
export function ArchiveTripSheet(props: Props) {
  const { tripId, tripName, onClose } = props
  // What the person opened the sheet to do. Somebody else may do it first: the button must not then turn into its opposite.
  const [archived] = useState(props.archived)
  const alreadyDone = props.archived !== archived
  const { open, unconfirmed } = useOpenBalances(props)
  const { showToast } = useToast()
  const set = useSetTripArchived(tripId)

  const run = async () => {
    if (alreadyDone) return onClose()
    try {
      await set.mutateAsync(!archived)
      showToast({ type: 'success', message: archived ? `${tripName} is back` : `${tripName} is archived` })
      onClose()
    } catch (err) {
      showToast({ type: 'error', message: friendlyMessage(err) })
    }
  }

  return (
    <Modal
      isOpen
      onClose={onClose}
      size="sm"
      title={archived ? 'Unarchive this trip?' : 'Archive this trip?'}
      footer={
        alreadyDone ? (
          <Button type="button" variant="secondary" fullWidth onClick={onClose}>
            Close
          </Button>
        ) : (
        <div className="flex gap-3">
          <Button type="button" variant="secondary" fullWidth onClick={onClose} disabled={set.isPending}>
            Not now
          </Button>
          <Button type="button" variant="primary" fullWidth onClick={run} isLoading={set.isPending}>
            {archived ? 'Unarchive' : 'Archive'}
          </Button>
        </div>
        )
      }
    >
      <div className="space-y-4">
        {alreadyDone ? (
          <p role="status" className="text-body text-[var(--text-primary)]">
            Somebody else has just {archived ? 'unarchived' : 'archived'} {tripName}. There is nothing left to do.
          </p>
        ) : archived ? (
          <p className="text-body text-[var(--text-secondary)]">
            {tripName} goes back to everyone’s list and can be changed again. Reminder emails carry on where they are switched on.
          </p>
        ) : (
          <>
          <p className="text-body text-[var(--text-primary)]">Everybody can still read the trip. Nobody can change it, and it leaves the list.</p>
          {open.length > 0 && (
            <Banner tone="warn" role="alert" title="Money is still owed on this trip.">
              {open.map((b) => (
                <p key={b.userId}>{b.text}</p>
              ))}
              {unconfirmed && <p>Payments marked as paid but not yet confirmed are not counted here.</p>}
              <p>Who owes what stays visible, but nobody can record a payment until the trip is unarchived.</p>
            </Banner>
          )}
          <ul className="list-disc space-y-1 pl-6 text-body text-[var(--text-secondary)]">
            <li>A payment already marked as paid can still be confirmed.</li>
            <li>No reminder emails are sent.</li>
            <li>An organiser can find it under “Archived” and unarchive it at any time.</li>
          </ul>
          </>
        )}
      </div>
    </Modal>
  )
}
