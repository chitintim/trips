import { UserAvatar, Badge, Button, Deadline, EmptyState, useToast } from '../../../components/ui'
import type { ParticipantWithUser } from '../../../lib/queries/useTrip'
import { getWaitlistQueue, getNextWaitlistOffer, type QueueParticipant } from '../lib/waitlist'
import { placeIsFreeToOffer, toRulePeople } from '../lib/capacityRule'
import { personName } from '../lib/personName'
import { useOfferWaitlistSpot, useClearWaitlistOffer } from '../lib/useWaitlistOffer'

interface WaitlistPanelProps {
  tripId: string
  participants: ParticipantWithUser[]
  isOrganizer: boolean
  /** The trip's number of places (null = no limit) and whether reply tracking is on. */
  capacityLimit?: number | null
  trackingOn?: boolean
}

const displayName = (p: ParticipantWithUser) => personName(p.user, { fallback: 'Someone' })

/**
 * Waitlist: the queue in the order people joined it, any offer with its expiry, and (organisers) a one-tap "Offer place" for whoever is next.
 * An offer is only possible while a place is really free (the database refuses otherwise); the reminder job emails the person.
 */
export function WaitlistPanel({ tripId, participants, isOrganizer, capacityLimit = null, trackingOn = true }: WaitlistPanelProps) {
  const { showToast } = useToast()
  const queue = getWaitlistQueue(participants as QueueParticipant[])
  const canOffer = placeIsFreeToOffer({ capacity: capacityLimit, trackingOn, people: toRulePeople(participants as QueueParticipant[]), now: Date.now() })
  const nextToOffer = canOffer ? getNextWaitlistOffer(queue) : null
  const offerSpot = useOfferWaitlistSpot(tripId)
  const clearOffer = useClearWaitlistOffer(tripId)

  if (queue.length === 0) {
    return <EmptyState compact icon="⏳" title="No one on the waitlist" />
  }

  return (
    <div className="space-y-2.5">
      {isOrganizer && !canOffer && !queue.some((e) => e.hasActiveOffer) && (
        <p className="text-sm text-[var(--text-secondary)]">No place is free yet. When someone drops out you can offer it to the first person here.</p>
      )}
      {queue.map((entry) => (
        <div
          key={entry.participant.user_id}
          className="flex flex-wrap items-center gap-3 p-3 rounded-[var(--radius-md)] bg-[var(--surface-raised)] border border-[var(--border-subtle)]"
        >
          <Badge variant="neutral" size="sm">
            #{entry.position}
          </Badge>
          <UserAvatar avatarData={entry.participant.user} size="sm" />
          <div className="flex-1 min-w-[8rem]">
            <p className="font-medium text-[var(--text-primary)] truncate">{displayName(entry.participant)}</p>
            {entry.hasActiveOffer && entry.participant.waitlist_offer_expires_at && (
              <Deadline date={entry.participant.waitlist_offer_expires_at} kind="offer" size="sm" />
            )}
            {entry.offerExpired && <span className="text-xs text-[var(--text-danger)]">Their last offer ran out without an answer</span>}
          </div>
          {isOrganizer && (
            <>
              {entry.hasActiveOffer ? (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    clearOffer.mutate(entry.participant.user_id, {
                      onSuccess: () => showToast({ type: 'success', message: `Offer to ${displayName(entry.participant)} withdrawn` }),
                      onError: (err) => showToast({ type: 'error', message: "Couldn't withdraw the offer", description: err instanceof Error ? err.message : undefined }),
                    })
                  }
                  isLoading={clearOffer.isPending && clearOffer.variables === entry.participant.user_id}
                >
                  Withdraw offer
                </Button>
              ) : nextToOffer?.participant.user_id === entry.participant.user_id ? (
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() =>
                    offerSpot.mutate(
                      { userId: entry.participant.user_id },
                      {
                        onSuccess: () => showToast({ type: 'success', message: "Offer sent. We'll email them about it, but it is worth telling them yourself." }),
                        onError: (err) => showToast({ type: 'error', message: "Couldn't offer the place", description: err instanceof Error ? err.message : undefined }),
                      }
                    )
                  }
                  isLoading={offerSpot.isPending}
                >
                  Offer place
                </Button>
              ) : null}
            </>
          )}
        </div>
      ))}
    </div>
  )
}
