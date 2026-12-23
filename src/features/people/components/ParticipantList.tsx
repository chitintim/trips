import type { ReactNode } from 'react'
import { Card, Disclosure, EmptyState, Section } from '../../../components/ui'
import { MetaText } from '../../../components/ui/MetaText'
import type { ParticipantWithUser } from '../../../lib/queries/useTrip'
import { formatDay, formatRelative } from '../../../lib/time'
import type { RsvpStanding } from '../lib/rsvpStanding'
import { standingTagWords } from '../lib/peopleWords'
import { rsvpChipFor, rsvpChipLabel, type RsvpChip } from '../lib/rsvpLabels'
import { NOT_JOINED_WORDS } from '../lib/contacts'
import { PersonRow } from './PersonRow'

interface ParticipantListProps {
  participants: ParticipantWithUser[]
  currentUserId?: string
  /** Status groups (the default), or one flat list for trips with reply tracking off, where confirmation_status means nothing. */
  groupByStatus?: boolean
  /** Tapping a name opens that person's sheet. */
  onSelect?: (participant: ParticipantWithUser) => void
  /** Standing per user id (see useRsvpStandings). When given, lapsed rows say "Trip full" / "Reply-by passed". */
  standings?: ReadonlyMap<string, RsvpStanding>
  /** The waitlist group, which sits after "No reply yet" (WaitlistPanel draws it; this list leaves those people out). */
  waitlist?: ReactNode
  /** Today on the trip's calendar, to word a "will know by" date that has passed. */
  today?: string
  /** When a reminder last went to each person (organisers): said of those who have not replied. */
  reminded?: ReadonlyMap<string, string>
  /** Organisers: who was put on the trip and has not joined, and whose address to draw beside the name. */
  notJoined?: ReadonlySet<string>
  addresses?: ReadonlyMap<string, string>
}

/**
 * Everybody on the trip, once: Going, Not sure, No reply yet, the waitlist, then Not going folded away. The heading says the reply, so no row repeats it.
 */
export function ParticipantList({ participants, currentUserId, groupByStatus = true, onSelect, standings, waitlist, today, reminded, notJoined, addresses }: ParticipantListProps) {
  if (participants.length === 0 && !waitlist) {
    return <EmptyState compact title="No one here yet" />
  }

  const row = (p: ParticipantWithUser) => {
    const standing = groupByStatus ? standings?.get(p.user_id) : undefined
    const tag = standing ? standingTagWords(standing) : null
    const waitingDate = groupByStatus && p.confirmation_status === 'conditional' ? p.conditional_date : null
    const unjoined = notJoined?.has(p.user_id)
    // No email goes to somebody who has not joined, so "reminded" is not said of them.
    const at = !unjoined && groupByStatus && (p.confirmation_status ?? 'pending') === 'pending' ? reminded?.get(p.user_id) : undefined
    const first = [
      p.role === 'organizer' ? 'Organiser' : null,
      unjoined ? NOT_JOINED_WORDS : null,
      tag,
      at ? `No reply · reminded ${formatRelative(at).toLowerCase()}` : null,
      waitingDate ? `${today && waitingDate < today ? 'Expected to know by' : 'Will know by'} ${formatDay(waitingDate)}` : null,
    ].filter(Boolean)
    const note = groupByStatus ? p.confirmation_note?.trim() : null
    const lines = [first.length ? <MetaText text={first.join(' · ')} /> : null, note ? `“${note}”` : null].filter(Boolean)
    return <PersonRow key={p.user_id} participant={p} isSelf={p.user_id === currentUserId} lines={lines} address={addresses?.get(p.user_id)} onSelect={onSelect} />
  }

  if (!groupByStatus) {
    return <Card noPadding>{participants.map(row)}</Card>
  }

  const members = (chip: RsvpChip) => participants.filter((p) => rsvpChipFor(p.confirmation_status) === chip)
  const group = (chip: RsvpChip) => {
    const list = members(chip)
    if (list.length === 0) return null
    return (
      <Section title={rsvpChipLabel(chip)} count={list.length}>
        <Card noPadding>{list.map(row)}</Card>
      </Section>
    )
  }
  const notGoing = members('not-going')

  return (
    <div className="space-y-6">
      {group('going')}
      {group('not-sure')}
      {group('no-reply')}
      {waitlist}
      {notGoing.length > 0 && (
        <Card noPadding>
          <Disclosure
            title={
              <>
                {rsvpChipLabel('not-going')} <span className="font-normal text-[var(--text-muted)]">{notGoing.length}</span>
              </>
            }
          >
            <div className="border-t border-[var(--border-subtle)]">{notGoing.map(row)}</div>
          </Disclosure>
        </Card>
      )}
    </div>
  )
}
