import { useState } from 'react'
import { UserAvatar, Badge, ConfirmationStatusBadge, Deadline, EmptyState } from '../../../components/ui'
import type { ParticipantWithUser } from '../../../lib/queries/useTrip'
import { getWaitlistQueue, type QueueParticipant } from '../lib/waitlist'
import { rsvpStandingTag, type RsvpStanding } from '../lib/rsvpStanding'
import { RSVP_CHIP_ORDER, rsvpChipFor, rsvpChipLabel } from '../lib/rsvpLabels'
import { personName } from '../lib/personName'


/** Groups follow the RSVP chips (Going / Not sure / No reply yet / Waitlist / Not going), several stored statuses per group. */
const GROUP_ORDER = RSVP_CHIP_ORDER

interface ParticipantListProps {
  participants: ParticipantWithUser[]
  currentUserId?: string
  /** Left out where nothing can be changed: your own row is then plain text too. */
  onSelect?: (participant: ParticipantWithUser) => void
  /**
   * Status-grouped with badges/deadlines/waitlist position (the default) vs.
   * a flat, non-interactive list of just avatar + name + organizer badge --
   * for trips with confirmation tracking off, where confirmation_status has
   * no meaning (People sub-task A: "plain participant list, no status
   * grouping").
   */
  groupByStatus?: boolean
  /** Organizer/admin viewing this list -- shows a per-row "Manage" affordance (remove from trip, etc). */
  canManage?: boolean
  onManage?: (participant: ParticipantWithUser) => void
  /** Standing per user id (see useRsvpStandings). When given, lapsed rows get a "Trip full" / "Replies closed" tag beside the badge. */
  standings?: ReadonlyMap<string, RsvpStanding>
}

/** Small per-row affordance, shown only when the viewer can manage the roster. A sibling of the row's own button/div (never nested inside it) to keep the markup valid. */
function ManageButton({ participant, onManage }: { participant: ParticipantWithUser; onManage: (participant: ParticipantWithUser) => void }) {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation()
        onManage(participant)
      }}
      aria-label={`Manage ${personName(participant.user, { fallback: 'this person' })}`}
      className="absolute right-2 top-1/2 -translate-y-1/2 px-2 py-1.5 rounded-[var(--radius-sm)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-sunken)] transition-colors"
    >
      <span aria-hidden="true">⋯</span>
    </button>
  )
}

/** A note under a name: two lines, and a tap shows all of it (and a second tap folds it again). Not a button, so it can sit inside a tappable row. */
function RowNote({ text }: { text: string }) {
  const [open, setOpen] = useState(false)
  return (
    <p
      onClick={(e) => {
        e.stopPropagation()
        setOpen((v) => !v)
      }}
      aria-expanded={open}
      className={`text-sm text-[var(--text-secondary)] mt-1 italic break-words cursor-pointer ${open ? '' : 'line-clamp-2'}`}
    >
      "{text}"
    </p>
  )
}

/**
 * Status-grouped participant list: avatars, notes, waitlist queue
 * position + live offer countdown where relevant.
 */
export function ParticipantList({ participants, currentUserId, onSelect, groupByStatus = true, canManage = false, onManage, standings }: ParticipantListProps) {
  if (participants.length === 0) {
    return <EmptyState compact icon="👥" title="No one here yet" />
  }

  if (!groupByStatus) {
    return (
      <div className="space-y-2">
        {participants.map((p) => (
          <div
            key={p.user_id}
            className={`relative w-full flex items-center gap-3 p-3 rounded-[var(--radius-md)] bg-[var(--surface-raised)] border border-[var(--border-subtle)] ${canManage ? 'pr-12' : ''}`}
          >
            <UserAvatar avatarData={p.user} size="md" />
            <span className="flex-1 min-w-0 font-medium text-[var(--text-primary)] truncate">
              {personName(p.user)}
              {p.user_id === currentUserId && <span className="text-[var(--text-muted)] font-normal"> (you)</span>}
            </span>
            {p.role === 'organizer' && (
              <Badge variant="secondary" size="sm">
                Organiser
              </Badge>
            )}
            {canManage && onManage && <ManageButton participant={p} onManage={onManage} />}
          </div>
        ))}
      </div>
    )
  }

  const waitlistQueue = getWaitlistQueue(participants as QueueParticipant[])
  const positionByUserId = new Map(waitlistQueue.map((e) => [e.participant.user_id, e]))

  const groups = GROUP_ORDER.map((chip) => ({
    chip,
    members: participants.filter((p) => rsvpChipFor(p.confirmation_status) === chip),
  })).filter((g) => g.members.length > 0)

  return (
    <div className="space-y-6">
      {groups.map((group) => (
        <div key={group.chip}>
          <div className="flex items-center gap-2 mb-2.5">
            <h3 className="text-sm font-semibold text-[var(--text-secondary)] uppercase tracking-wide">
              {rsvpChipLabel(group.chip)}
            </h3>
            <Badge variant="neutral" size="sm">
              {group.members.length}
            </Badge>
          </div>
          <div className="space-y-2">
            {group.members.map((p) => {
              const waitlistEntry = group.chip === 'waitlist' ? positionByUserId.get(p.user_id) : undefined
              const isSelf = p.user_id === currentUserId
              const standing = standings?.get(p.user_id)
              const tag = standing ? rsvpStandingTag(standing) : null
              const rowContent = (
                <>
                  <UserAvatar avatarData={p.user} size="md" />
                  <div className="flex-1 min-w-0">
                    {/* name (wraps rather than squeezing to a few letters), then the chips on a line of their own, then the note */}
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="font-medium text-[var(--text-primary)] break-words min-w-0">
                        {personName(p.user)}
                        {isSelf && <span className="text-[var(--text-muted)] font-normal"> (you)</span>}
                      </span>
                      {p.role === 'organizer' && (
                        <Badge variant="secondary" size="sm">
                          Organiser
                        </Badge>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 mt-1">
                      <ConfirmationStatusBadge status={p.confirmation_status || 'pending'} size="sm" />
                      {tag && <span className="text-xs text-[var(--text-muted)]">{tag}</span>}
                    </div>
                    {p.confirmation_note && <RowNote text={p.confirmation_note} />}
                    {waitlistEntry && (
                      <div className="flex items-center gap-2 mt-1.5 flex-wrap">
                        <Badge variant="info" size="sm">
                          Queue position #{waitlistEntry.position}
                        </Badge>
                        {waitlistEntry.hasActiveOffer && p.waitlist_offer_expires_at && (
                          <Deadline date={p.waitlist_offer_expires_at} kind="offer" size="sm" />
                        )}
                      </div>
                    )}
                    {p.confirmation_status === 'conditional' && p.conditional_date && (
                      <div className="mt-1.5">
                        <Deadline date={p.conditional_date} kind="deadline" size="sm" />
                      </div>
                    )}
                  </div>
                </>
              )
              return (
                <div key={p.user_id} className="relative">
                  {isSelf && onSelect ? (
                    <button
                      type="button"
                      onClick={() => onSelect(p)}
                      className={`w-full flex items-center gap-3 p-3 rounded-[var(--radius-md)] bg-[var(--surface-raised)] border border-[var(--border-subtle)] hover:border-accent-300 transition-colors text-left ${canManage ? 'pr-12' : ''}`}
                    >
                      {rowContent}
                    </button>
                  ) : (
                    // Non-self rows have nothing to select (only you can edit
                    // your own RSVP) -- render as a plain, non-interactive
                    // row (same treatment as the flat groupByStatus=false
                    // path) instead of a button that silently no-ops on tap.
                    <div
                      className={`w-full flex items-center gap-3 p-3 rounded-[var(--radius-md)] bg-[var(--surface-raised)] border border-[var(--border-subtle)] ${canManage ? 'pr-12' : ''}`}
                    >
                      {rowContent}
                    </div>
                  )}
                  {canManage && onManage && <ManageButton participant={p} onManage={onManage} />}
                </div>
              )
            })}
          </div>
        </div>
      ))}
    </div>
  )
}
