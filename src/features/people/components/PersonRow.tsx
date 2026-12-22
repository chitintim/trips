import type { ReactNode } from 'react'
import { IconButton, Row, UserAvatar, type RowTone } from '../../../components/ui'
import type { ParticipantWithUser } from '../../../lib/queries/useTrip'
import { personName } from '../lib/personName'

interface PersonRowProps {
  participant: ParticipantWithUser
  isSelf: boolean
  /** Organiser, their note, or their place in the queue. Each entry is a line of its own. */
  lines?: ReactNode[]
  tone?: RowTone
  /** Given where the viewer may manage people: draws "more" on the right. */
  onManage?: (participant: ParticipantWithUser) => void
  /** Your own row: tapping it opens your reply. */
  onSelect?: (participant: ParticipantWithUser) => void
}

/** One person in the list: avatar, the name in full, one second line, and "more" for organisers. */
export function PersonRow({ participant, isSelf, lines = [], tone, onManage, onSelect }: PersonRowProps) {
  return (
    <Row
      leading={<UserAvatar avatarData={participant.user} size="md" />}
      title={
        <>
          {personName(participant.user)}
          {isSelf && <span className="font-normal text-[var(--text-muted)]"> (you)</span>}
        </>
      }
      meta={
        lines.length > 0
          ? lines.map((line, i) => (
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
      action={
        onManage && <IconButton icon="more" label={`Manage ${personName(participant.user, { fallback: 'this person' })}`} onClick={() => onManage(participant)} />
      }
    />
  )
}
