import type { ReactNode } from 'react'
import { Card, Disclosure, EmptyState, Section } from '../../../components/ui'
import type { ParticipantWithUser } from '../../../lib/queries/useTrip'
import { formatDay } from '../../../lib/time'
import type { RsvpStanding } from '../lib/rsvpStanding'
import { standingTagWords } from '../lib/peopleWords'
import { rsvpChipFor, rsvpChipLabel, type RsvpChip } from '../lib/rsvpLabels'
import { PersonRow } from './PersonRow'

interface ParticipantListProps {
  participants: ParticipantWithUser[]
  currentUserId?: string
  /** Status groups (the default), or one flat list for trips with reply tracking off, where confirmation_status means nothing. */
  groupByStatus?: boolean
  /** Organiser/admin viewing this list: shows "more" on each row (remove from trip, etc). */
  canManage?: boolean
  onManage?: (participant: ParticipantWithUser) => void
  /** Your own row opens your reply (grouped view only; nobody can change anybody else's). */
  onSelect?: (participant: ParticipantWithUser) => void
  /** Standing per user id (see useRsvpStandings). When given, lapsed rows say "Trip full" / "Reply-by passed". */
  standings?: ReadonlyMap<string, RsvpStanding>
  /** The waitlist group, which sits after "No reply yet" (WaitlistPanel draws it; this list leaves those people out). */
  waitlist?: ReactNode
  /** Today on the trip's calendar, to word a "will know by" date that has passed. */
  today?: string
}

/**
 * Everybody on the trip, once: Going, Not sure, No reply yet, the waitlist, then Not going folded away. The heading says the reply, so no row repeats it.
 */
export function ParticipantList({ participants, currentUserId, groupByStatus = true, canManage = false, onManage, onSelect, standings, waitlist, today }: ParticipantListProps) {
  if (participants.length === 0 && !waitlist) {
    return <EmptyState compact title="No one here yet" />
  }

  const manage = canManage ? onManage : undefined
  const row = (p: ParticipantWithUser) => {
    const standing = groupByStatus ? standings?.get(p.user_id) : undefined
    const tag = standing ? standingTagWords(standing) : null
    const waitingDate = groupByStatus && p.confirmation_status === 'conditional' ? p.conditional_date : null
    const first = [
      p.role === 'organizer' ? 'Organiser' : null,
      tag,
      waitingDate ? `${today && waitingDate < today ? 'Expected to know by' : 'Will know by'} ${formatDay(waitingDate)}` : null,
    ].filter(Boolean)
    const note = groupByStatus ? p.confirmation_note?.trim() : null
    const lines = [first.join(' · '), note ? `“${note}”` : ''].filter(Boolean)
    const isSelf = p.user_id === currentUserId
    return <PersonRow key={p.user_id} participant={p} isSelf={isSelf} lines={lines} onManage={manage} onSelect={isSelf && groupByStatus ? onSelect : undefined} />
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
