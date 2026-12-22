import type { ReactNode } from 'react'
import { AvatarStack, Card, Markdown, Row, Section } from '../../../components/ui'
import type { ParticipantWithUser } from '../../../lib/queries/useTrip'
import { buildWhosIn, type WhosInEntry } from '../lib/whosIn'

/**
 * The trip brief's sections, composed by Today: the organiser's message and who is coming.
 */

export function OrganizerMessageCard({ message }: { message: string | null }) {
  if (!message) return null
  return (
    <Section title="From the organiser">
      <Card>
        {/* The shared renderer, as for notes: a link is named, never shown as a full address. */}
        <Markdown className="break-words text-body text-[var(--text-primary)] [&_a]:[overflow-wrap:anywhere] [&_a]:[word-break:normal]">{message}</Markdown>
      </Card>
    </Section>
  )
}

/** "Olivia, Marcus, Priya, Siobhán and 2 more". */
function nameList(people: ReadonlyArray<Pick<WhosInEntry, 'firstName'>>, max = 4): string {
  const names = people.map((p) => p.firstName)
  if (names.length <= max) return names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
  return `${names.slice(0, max).join(', ')} and ${names.length - max} more`
}

/**
 * "Who's coming": one row per reply that anybody has given (going first), with names. The words carry the reply, never colour. `children` are the rows
 * about places and the reply-by date.
 */
export function WhosInRow({
  participants,
  trackingOn = true,
  onOpenPeople,
  children,
}: {
  participants: ParticipantWithUser[]
  trackingOn?: boolean
  onOpenPeople?: () => void
  children?: ReactNode
}) {
  const model = buildWhosIn(
    participants.map((p) => ({ id: p.user_id, name: p.user?.full_name, status: p.confirmation_status, active: p.active })),
    trackingOn,
  )
  if (model.total === 0) return null
  const byId = new Map(participants.map((p) => [p.user_id, p]))
  return (
    <Section title={trackingOn ? "Who's coming" : "Who's on this trip"}>
      <Card noPadding>
        {model.groups.map((g) => (
          <Row
            key={g.chip}
            title={g.chip === 'everyone' ? `${g.count} ${g.count === 1 ? 'person' : 'people'}` : g.chip === 'going' ? `${g.count} going` : `${g.label} · ${g.count}`}
            meta={nameList(g.people)}
            trailing={
              g.chip === 'going' || g.chip === 'everyone' ? (
                <AvatarStack people={g.people.map((p) => ({ id: p.id, name: p.fullName, avatar: byId.get(p.id)?.user }))} />
              ) : undefined
            }
            onClick={onOpenPeople}
          />
        ))}
        {children}
      </Card>
    </Section>
  )
}
