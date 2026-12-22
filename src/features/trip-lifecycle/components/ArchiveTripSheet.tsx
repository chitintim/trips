import { Button, Modal, useToast } from '../../../components/ui'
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
function useOpenBalances({ tripId, baseCurrency = 'GBP', participants = [], frozen }: Props): { userId: string; text: string }[] {
  const { data: money } = useExpenses(tripId)
  const { data: carryovers = [] } = useSettlementCarryovers(tripId)
  if (!money) return []
  const ids = withMoneyParticipants(participants.map((p) => p.user_id), money.expenses, money.settlements, baseCurrency, carryovers)
  const computed = computeBalances(money.expenses, money.settlements, ids, baseCurrency, carryovers).balances
  const balances = frozen ? settleFrozenDrift(computed, money.expenses, money.settlements, baseCurrency) : computed
  return balances
    .filter((b) => b.netBalanceMinor !== 0)
    .map((b) => {
      const name = personName(participants.find((p) => p.user_id === b.userId)?.user, { fallback: 'Someone' })
      return { userId: b.userId, text: `${name} ${b.netBalanceMinor < 0 ? 'owes' : 'is owed'} ${formatMoneyMinor(Math.abs(b.netBalanceMinor), baseCurrency, { mode: 'exact' })}` }
    })
}

/** Confirms archiving (or unarchiving). Reversible, and says so. */
export function ArchiveTripSheet(props: Props) {
  const { tripId, tripName, archived, onClose } = props
  const open = useOpenBalances(props)
  const { showToast } = useToast()
  const set = useSetTripArchived(tripId)

  const run = async () => {
    try {
      await set.mutateAsync(!archived)
      showToast({ type: 'success', message: archived ? `${tripName} is back` : `${tripName} is archived` })
      onClose()
    } catch (err) {
      showToast({ type: 'error', message: friendlyMessage(err) })
    }
  }

  return (
    <Modal isOpen onClose={onClose} size="sm" title={archived ? 'Unarchive this trip?' : 'Archive this trip?'}>
      <div className="space-y-4">
        {archived ? (
          <p className="text-sm text-[var(--text-secondary)]">
            {tripName} goes back to everyone’s list and can be changed again. Reminder emails carry on where they are switched on.
          </p>
        ) : (
          <>
          {open.length > 0 && (
            <div role="alert" className="space-y-1 rounded-[var(--radius-md)] border border-[var(--border-warn-soft)] bg-[var(--surface-warn-soft)] p-3 text-sm text-[var(--text-warn-on-soft)]">
              <p className="font-medium">Money is still owed on this trip.</p>
              {open.map((b) => (
                <p key={b.userId}>{b.text}</p>
              ))}
              <p>Who owes what stays visible, but nobody can record a payment until the trip is unarchived.</p>
            </div>
          )}
          <ul className="list-disc space-y-1 pl-5 text-sm text-[var(--text-secondary)]">
            <li>It moves to everyone’s “Archived” list and can still be read, money included.</li>
            <li>Nothing can be added or changed: no expenses, answers, plans, invites or new payments. A payment already marked as paid can still be confirmed.</li>
            <li>No reminder emails are sent.</li>
            <li>An organiser can unarchive it at any time.</li>
          </ul>
          </>
        )}
        <div className="flex justify-end gap-3">
          <Button variant="ghost" onClick={onClose} disabled={set.isPending}>
            Cancel
          </Button>
          <Button onClick={run} isLoading={set.isPending}>
            {archived ? 'Unarchive' : 'Archive'}
          </Button>
        </div>
      </div>
    </Modal>
  )
}
