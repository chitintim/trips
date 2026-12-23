import type { ReactNode } from 'react'
import { Button, Card, Section, useToast } from '../../../components/ui'
import type { ParticipantWithUser } from '../../../lib/queries/useTrip'
import { getWaitlistQueue, getNextWaitlistOffer, type QueueParticipant } from '../lib/waitlist'
import { placeIsFreeToOffer, toRulePeople } from '../lib/capacityRule'
import { personName } from '../lib/personName'
import { offerEndsSoon, offerEndsWords, queueWords } from '../lib/peopleWords'
import { useOfferWaitlistSpot, useClearWaitlistOffer } from '../lib/useWaitlistOffer'
import { NOT_JOINED_WORDS } from '../lib/contacts'
import { PersonRow } from './PersonRow'

interface WaitlistPanelProps {
  tripId: string
  participants: ParticipantWithUser[]
  isOrganizer: boolean
  /** The trip's number of places (null = no limit) and whether reply tracking is on. */
  capacityLimit?: number | null
  trackingOn?: boolean
  currentUserId?: string
  onSelect?: (participant: ParticipantWithUser) => void
  notJoined?: ReadonlySet<string>
  addresses?: ReadonlyMap<string, string>
}

const displayName = (p: ParticipantWithUser) => personName(p.user, { fallback: 'Someone' })

/**
 * The waitlist group of the People list: the queue in the order people joined it, any offer with the time it has left, and (organisers) "Offer place" for
 * whoever is next. An offer is only possible while a place is really free (the database refuses otherwise); the reminder job emails the person.
 */
export function WaitlistPanel({ tripId, participants, isOrganizer, capacityLimit = null, trackingOn = true, currentUserId, onSelect, notJoined, addresses }: WaitlistPanelProps) {
  const { showToast } = useToast()
  const queue = getWaitlistQueue(participants as QueueParticipant[])
  const canOffer = placeIsFreeToOffer({ capacity: capacityLimit, trackingOn, people: toRulePeople(participants as QueueParticipant[]), now: Date.now() })
  const nextToOffer = canOffer ? getNextWaitlistOffer(queue) : null
  const offerSpot = useOfferWaitlistSpot(tripId)
  const clearOffer = useClearWaitlistOffer(tripId)

  const withdraw = (p: ParticipantWithUser) =>
    clearOffer.mutate(p.user_id, {
      onSuccess: () => showToast({ type: 'success', message: `Offer to ${displayName(p)} withdrawn` }),
      onError: (err) => showToast({ type: 'error', message: "Couldn't withdraw the offer", description: err instanceof Error ? err.message : undefined }),
    })
  const offer = (p: ParticipantWithUser) =>
    offerSpot.mutate(
      { userId: p.user_id },
      {
        onSuccess: () => showToast({ type: 'success', message: "Offer sent. We'll email them about it, but it is worth telling them yourself." }),
        onError: (err) => showToast({ type: 'error', message: "Couldn't offer the place", description: err instanceof Error ? err.message : undefined }),
      }
    )

  return (
    <Section id="waitlist" title="Waitlist" count={queue.length}>
      <Card noPadding>
        {isOrganizer && queue.length > 0 && !canOffer && !queue.some((e) => e.hasActiveOffer) && (
          <p className="border-b border-[var(--border-subtle)] px-4 py-3 text-meta text-[var(--text-secondary)]">
            No place is free yet. When someone drops out you can offer it to the first person here.
          </p>
        )}
        {queue.length === 0 && <p className="px-4 py-3 text-body text-[var(--text-secondary)]">No one on the waitlist.</p>}
        {queue.map((entry) => {
          const p = entry.participant
          const expires = entry.hasActiveOffer ? p.waitlist_offer_expires_at : null
          const place = expires ? `${queueWords(entry.position)} · ${offerEndsWords(expires)}` : queueWords(entry.position)
          const lines: ReactNode[] = [expires && offerEndsSoon(expires) ? <span className="text-[var(--text-warn)]">{place}</span> : place]
          if (entry.offerExpired) lines.push('Their last offer ran out without an answer')
          if (notJoined?.has(p.user_id)) lines.unshift(NOT_JOINED_WORDS)
          if (p.role === 'organizer') lines.unshift('Organiser')
          const note = p.confirmation_note?.trim()
          if (note) lines.push(`“${note}”`)
          const isNext = nextToOffer?.participant.user_id === p.user_id
          return (
            <div key={p.user_id} className="row-line">
              <PersonRow participant={p} isSelf={p.user_id === currentUserId} lines={lines} address={addresses?.get(p.user_id)} onSelect={onSelect} />
              {isOrganizer && (entry.hasActiveOffer || isNext) && (
                // Under the name, not beside it: a long name keeps the whole width at 320px.
                <div className="pb-3 pl-[68px] pr-4 pt-2">
                  {entry.hasActiveOffer ? (
                    <Button variant="secondary" size="sm" onClick={() => withdraw(p)} isLoading={clearOffer.isPending && clearOffer.variables === p.user_id}>
                      Withdraw offer
                    </Button>
                  ) : (
                    <Button variant="secondary" size="sm" onClick={() => offer(p)} isLoading={offerSpot.isPending}>
                      Offer place
                    </Button>
                  )}
                </div>
              )}
            </div>
          )
        })}
      </Card>
    </Section>
  )
}
