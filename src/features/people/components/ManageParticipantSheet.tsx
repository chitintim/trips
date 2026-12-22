import { useEffect, useState } from 'react'
import { Banner, Modal, Button, UserAvatar, useToast } from '../../../components/ui'
import { useSetParticipantActive, useSetParticipantRole } from '../../../lib/queries/useConfirmations'
import { useExpenses } from '../../../lib/queries/useExpenses'
import { useSettlementCarryovers } from '../../../lib/queries/useSettlements'
import type { ParticipantWithUser } from '../../../lib/queries/useTrip'
import { evaluateRemovalGuard } from '../lib/removalGuard'
import { formatMoneyMinor } from '../../expenses/lib/formatMoney'
import { removalReason } from '../lib/removalReason'
import { firstNameOf, personName } from '../lib/personName'
import { rsvpStatusLabel } from '../lib/rsvpLabels'

interface ManageParticipantSheetProps {
  tripId: string
  /** The participant being managed. Rendered only while this is set (see PeopleTab -- conditional mount keeps the balance fetch below from firing unless the sheet is actually open). */
  participant: ParticipantWithUser
  onClose: () => void
  /** Full active roster -- used for the "last organizer" guardrail and to seed the balance computation. */
  participants: ParticipantWithUser[]
  /** Trip's base currency, for formatting the outstanding-balance note. */
  baseCurrency: string
  /** The trip is frozen (settled): a few pence of old rounding is not a balance. */
  frozen?: boolean
  /** Whether this trip tracks RSVP confirmation status -- hides the status badge when it carries no meaning. */
  confirmationEnabled: boolean
  currentUserId?: string
}

/**
 * Organizer/admin "manage participant" sheet, opened from the People tab's
 * participant list (feature request: "add or remove people tagged to a
 * trip"). Deliberately small -- a name/role recap, an optional outstanding-
 * balance heads-up, and a single reversible "Remove from trip" action gated
 * behind an inline confirm step. No role-editing here (out of scope for this
 * pass); the only mutation is trip_participants.active, which
 * useParticipants/blockers already treat as the soft-delete flag.
 */
export function ManageParticipantSheet({
  tripId,
  participant,
  onClose,
  participants,
  baseCurrency,
  frozen = false,
  confirmationEnabled,
  currentUserId,
}: ManageParticipantSheetProps) {
  const { showToast } = useToast()
  const setActive = useSetParticipantActive(tripId)
  const setRole = useSetParticipantRole(tripId)
  // Balance data is only needed to populate the inline heads-up note, so it's
  // fetched lazily here rather than in PeopleTab -- this sheet only mounts
  // while an organizer/admin has actually opened it (see PeopleTab.tsx).
  const { data: expensesData } = useExpenses(tripId)
  // Folded cross-trip carryovers count toward the outstanding-balance note
  // below -- same balance math (and same inputs) as every Money surface.
  const { data: carryovers = [] } = useSettlementCarryovers(tripId)

  const [confirming, setConfirming] = useState(false)

  // Fresh-state guarantee: reset the confirm step whenever a different
  // participant is opened, so a stale "confirming" state can never leak
  // from a previous person onto this one.
  useEffect(() => {
    setConfirming(false)
  }, [participant.user_id])

  const name = personName(participant.user, { fallback: 'This person' })
  const isSelf = participant.user_id === currentUserId

  const organizerCount = participants.filter((p) => p.role === 'organizer').length
  const isSoleOrganizer = participant.role === 'organizer' && organizerCount <= 1

  // Same rules as the server trigger guard_participant_removal (see
  // removalGuard.ts). While the expense data is still loading the guard
  // reports `loading` and removal stays blocked -- a missing balance must
  // never read as "no balance".
  const guard = evaluateRemovalGuard({
    userId: participant.user_id,
    expenses: expensesData?.expenses,
    settlements: expensesData?.settlements,
    carryovers,
    activeUserIds: participants.map((p) => p.user_id),
    baseCurrency,
    frozen,
  })
  const blockingBalance = guard.hasBalance
  const hasOpenSettlement = guard.hasOpenSettlement
  const balanceMinor = guard.netBalanceMinor ?? 0
  const blockRemoval = guard.blocked
  const whyNot = removalReason({ isSoleOrganizer, guard, firstName: isSelf ? '' : firstNameOf(participant.user) || 'this person' })

  const handleRole = async (role: 'organizer' | 'participant') => {
    try {
      await setRole.mutateAsync({ userId: participant.user_id, role })
      showToast({ type: 'success', message: role === 'organizer' ? `${name} is now an organiser` : `${name} is no longer an organiser` })
    } catch (err) {
      showToast({ type: 'error', message: "Couldn't change their role", description: err instanceof Error ? err.message : undefined })
    }
  }

  const handleRemove = async () => {
    if (blockRemoval) {
      showToast({
        type: 'error',
        message: guard.loading ? 'Still checking balances' : `${name} can't be removed yet`,
        description: guard.loading
          ? 'Try again in a moment.'
          : 'Settle up (and let any payment in progress finish) before removing them.',
      })
      return
    }
    try {
      await setActive.mutateAsync({ userId: participant.user_id, active: false })
      showToast({ type: 'success', message: `${name} removed from the trip`, description: 'Their past expenses stay in the ledger. If you add them back they start again with no reply.' })
      onClose()
    } catch (err) {
      showToast({ type: 'error', message: "Couldn't remove this person", description: err instanceof Error ? err.message : undefined })
    }
  }

  return (
    <Modal isOpen onClose={onClose} size="sm" title="Manage person">
      <div className="space-y-4">
        <div className="flex items-center gap-3">
          <UserAvatar avatarData={participant.user} size="md" />
          <div className="min-w-0 flex-1">
            <p className="break-words text-body font-semibold text-[var(--text-primary)]">
              {name}
              {isSelf && <span className="font-normal text-[var(--text-muted)]"> (you)</span>}
            </p>
            <p className="text-meta text-[var(--text-muted)]">
              {[participant.role === 'organizer' ? 'Organiser' : 'Participant', confirmationEnabled ? rsvpStatusLabel(participant.confirmation_status) : null]
                .filter(Boolean)
                .join(' · ')}
            </p>
          </div>
        </div>

        {blockingBalance && (
          <Banner tone="warn">
            {balanceMinor > 0 ? `${name} is owed ${formatMoneyMinor(balanceMinor, baseCurrency)}` : `${name} owes ${formatMoneyMinor(-balanceMinor, baseCurrency)}`}
            {'. Settle up before removing them, or the group balances will no longer add up.'}
          </Banner>
        )}
        {!blockingBalance && guard.hasUnconvertedExpenses && (
          <Banner tone="warn">
            {name} paid or shares expenses that have no exchange rate yet, so their balance can&apos;t be worked out. Add the rate to those expenses before
            removing them.
          </Banner>
        )}
        {!blockingBalance && hasOpenSettlement && (
          <Banner tone="warn">
            {name} has a payment still in progress (marked paid but not yet confirmed, or still suggested). Let it finish before removing them. If it is only an
            out-of-date suggestion, an organiser can unfreeze balances on the Settle up screen and freeze again to refresh the suggestions.
          </Banner>
        )}

        {!confirming ? (
          <>
            {isSoleOrganizer && (
              <Banner tone="warn">
                {name} is the only organiser on this trip. Make someone else an organiser before removing them or stepping them down, or the trip will have
                nobody able to manage it.
              </Banner>
            )}
            <div className="space-y-3">
              <p className="text-body text-[var(--text-secondary)]">
                {participant.role === 'organizer' ? 'Organisers can manage the trip, invite people and answer for the group.' : 'Make them an organiser so they can help run the trip.'}
              </p>
              {participant.role === 'organizer' ? (
                <Button
                  variant="secondary"
                  fullWidth
                  onClick={() => handleRole('participant')}
                  isLoading={setRole.isPending}
                  missing={isSoleOrganizer ? { text: 'Make someone else an organiser first.' } : null}
                >
                  Step down as organiser
                </Button>
              ) : (
                <Button variant="secondary" fullWidth onClick={() => handleRole('organizer')} isLoading={setRole.isPending}>
                  Make organiser
                </Button>
              )}
              <Button variant="danger-quiet" fullWidth onClick={() => setConfirming(true)} missing={whyNot ? { text: whyNot } : null}>
                Remove from trip
              </Button>
            </div>
          </>
        ) : (
          <div className="space-y-4">
            <Banner tone="danger">
              Removes {name} from the trip. They can no longer see it, and any place or spot on the waitlist they had is freed. Their past expenses stay in the
              ledger. If you add them back later they start again with no reply.
            </Banner>
            <div className="space-y-2">
              <Button variant="danger" fullWidth onClick={handleRemove} isLoading={setActive.isPending}>
                Yes, remove {name}
              </Button>
              <Button variant="secondary" fullWidth onClick={() => setConfirming(false)} disabled={setActive.isPending}>
                Keep them
              </Button>
            </div>
          </div>
        )}
      </div>
    </Modal>
  )
}
