import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { queryKeys } from '../../../lib/queries/queryKeys'
import { displayNames } from '../../expenses/claims/claimNames'
import { Button, ButtonStack, Card, Modal, Section, SheetFooter, useToast } from '../../../components/ui'
import type { ParticipantWithUser } from '../../../lib/queries/useTrip'
import { getWaitlistQueue, getNextWaitlistOffer, type QueueParticipant } from '../lib/waitlist'
import { placeIsFreeToOffer, toRulePeople } from '../lib/capacityRule'
import { personName } from '../lib/personName'
import { offerEndsSoon, offerEndsWords, queueWords } from '../lib/peopleWords'
import { useOfferWaitlistSpot, useClearWaitlistOffer } from '../lib/useWaitlistOffer'
import { NOT_JOINED_WORDS } from '../lib/contacts'
import { PersonRow } from './PersonRow'
import { friendlyMessage } from '../../../lib/errors/friendlyError'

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

  // Taking an offer back has its own step, about whoever's offer is still live: taken up (or run out) meanwhile, the step goes and nothing is written.
  const [askingAbout, setAskingAbout] = useState<string | null>(null)
  const asking = queue.find((e) => e.participant.user_id === askingAbout && e.hasActiveOffer)?.participant ?? null
  const firsts = displayNames(participants.map((p) => ({ id: p.user_id, fullName: displayName(p) })))
  const shortName = (p: ParticipantWithUser) => firsts.get(p.user_id)?.label ?? displayName(p)

  // They answered "yes" while the step was open (the list was read again under it): say why it closed (round 2 ruling).
  const taken = !!askingAbout && participants.some((p) => p.user_id === askingAbout && p.confirmation_status === 'confirmed')
  const closeAsTaken = useCallback(() => {
    setAskingAbout(null)
    showToast({ type: 'info', message: "They've just taken the place, so there's nothing to take back." })
  }, [showToast])
  useEffect(() => {
    if (taken) closeAsTaken()
  }, [taken, closeAsTaken])

  const queryClient = useQueryClient()
  const takeBack = async (p: ParticipantWithUser) => {
    // Read again first: they may have answered since this list was read.
    if (navigator.onLine) {
      await queryClient.refetchQueries({ queryKey: queryKeys.participants(tripId) })
      const fresh = queryClient.getQueryData<ParticipantWithUser[]>(queryKeys.participants(tripId))?.find((x) => x.user_id === p.user_id)
      const ends = fresh?.waitlist_offer_expires_at
      if (fresh && !(fresh.confirmation_status === 'waitlist' && ends && new Date(ends).getTime() > Date.now())) {
        // somebody who took the place is told about above, once; an offer that simply ran out just closes
        if (fresh.confirmation_status !== 'confirmed') setAskingAbout(null)
        return
      }
    }
    try {
      await clearOffer.mutateAsync(p.user_id)
      setAskingAbout(null)
      showToast({ type: 'success', message: `Offer to ${shortName(p)} taken back` })
    } catch (err) {
      showToast({ type: 'error', message: "Couldn't withdraw the offer", description: friendlyMessage(err) })
    }
  }
  const offer = (p: ParticipantWithUser) =>
    offerSpot.mutate(
      { userId: p.user_id },
      {
        onSuccess: () => showToast({ type: 'success', message: "Offer sent. We'll email them about it, but it is worth telling them yourself." }),
        onError: (err) => showToast({ type: 'error', message: "Couldn't offer the place", description: friendlyMessage(err) }),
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
                    <Button write variant="secondary" size="sm" onClick={() => setAskingAbout(p.user_id)}>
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
      {asking && (
        <Modal isOpen onClose={() => setAskingAbout(null)} title={`Take the offer back from ${shortName(asking)}?`} size="sm">
          <p className="text-body text-[var(--text-primary)]">They may have had an email about it, so it's kind to tell them yourself. They stay on the waitlist.</p>
          <SheetFooter>
            <ButtonStack>
              <Button write fullWidth onClick={() => takeBack(asking)}>
                Take it back
              </Button>
              <Button fullWidth variant="secondary" onClick={() => setAskingAbout(null)}>
                Leave it
              </Button>
            </ButtonStack>
          </SheetFooter>
        </Modal>
      )}
    </Section>
  )
}
