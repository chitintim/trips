import { Chip, UserAvatar } from '../../../components/ui'
import { offerable } from '../../../lib/deletedMember'
import type { ParticipantWithUser } from '../../../lib/queries/useTrip'
import { rsvpStatusLabel } from '../../people/lib/rsvpLabels'

export interface ParticipantChipRowProps {
  participants: ParticipantWithUser[]
  selectedUserIds: string[]
  onToggle: (userId: string) => void
  disabled?: boolean
  /** The people going. Given, they come first and the others sit under their own heading, each with a status word. */
  goingIds?: string[]
}

/**
 * "Who was there?" participant chip row (plan §10 details step): defaults
 * to all participants selected, writes to expenses.participant_ids. Also
 * reused as the base multi-select for the split step.
 */
export function ParticipantChipRow({ participants, selectedUserIds, onToggle, disabled, goingIds }: ParticipantChipRowProps) {
  const offered = offerable(participants, selectedUserIds)
  const going = goingIds ? offered.filter((p) => goingIds.includes(p.user_id)) : offered
  const others = goingIds ? offered.filter((p) => !goingIds.includes(p.user_id)) : []
  const chips = (list: ParticipantWithUser[], status: boolean) => (
    <div className="flex flex-wrap gap-2">
      {list.map((p) => (
        <Chip
          key={p.user_id}
          selected={selectedUserIds.includes(p.user_id)}
          onClick={() => onToggle(p.user_id)}
          disabled={disabled}
          icon={<UserAvatar avatarData={p.user} size="xs" alt={p.user.full_name ?? p.user.email} />}
        >
          {p.user.full_name || p.user.email}
          {p.active === false ? ' (left the trip)' : status ? ` · ${rsvpStatusLabel(p.confirmation_status)}` : ''}
        </Chip>
      ))}
    </div>
  )
  if (others.length === 0) return chips(going, false)
  return (
    <div className="space-y-2">
      {chips(going, false)}
      <p className="text-meta font-semibold text-[var(--text-secondary)]">Not going, or not sure yet</p>
      {chips(others, true)}
    </div>
  )
}
