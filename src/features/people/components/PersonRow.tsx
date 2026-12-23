import type { ReactNode } from 'react'
import { Row, UserAvatar, type RowTone } from '../../../components/ui'
import type { ParticipantWithUser } from '../../../lib/queries/useTrip'
import { personName } from '../lib/personName'

interface PersonRowProps {
  participant: ParticipantWithUser
  isSelf: boolean
  /** Organiser, their note, or their place in the queue. Each entry is a line of its own. */
  lines?: ReactNode[]
  tone?: RowTone
  /** Organisers, and only where the name is not enough (see addressesBeside). */
  address?: string
  /** Tapping the name opens the person's sheet. */
  onSelect?: (participant: ParticipantWithUser) => void
}

/** One person in the list: avatar, the name in full, one second line. */
export function PersonRow({ participant, isSelf, lines = [], tone, address, onSelect }: PersonRowProps) {
  const all = address ? [<span className="break-all">{address}</span>, ...lines] : lines
  return (
    <Row
      data-testid="person-row"
      leading={<UserAvatar avatarData={participant.user} size="md" alt="" />}
      title={
        <>
          {personName(participant.user)}
          {isSelf && <span className="font-normal text-[var(--text-muted)]"> (you)</span>}
        </>
      }
      meta={
        all.length > 0
          ? all.map((line, i) => (
              <span key={i} className="block">
                {line}
              </span>
            ))
          : undefined
      }
      metaTone={tone}
      onClick={onSelect ? () => onSelect(participant) : undefined}
      aria-haspopup={onSelect ? 'dialog' : undefined}
      chevron={false}
    />
  )
}
