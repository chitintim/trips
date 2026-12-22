// The trip menu's lifecycle entries and their sheets, so the trip screen only needs one small hunk for each.
/* eslint-disable react-refresh/only-export-components */
import type { IconName } from '../../../components/ui'
import type { ParticipantWithUser } from '../../../lib/queries/useTrip'
import { ArchiveTripSheet } from './ArchiveTripSheet'
import { DeleteTripSheet } from './DeleteTripSheet'
import { LeaveTripSheet } from './LeaveTripSheet'

export type LifecycleSheet = 'archive' | 'leave' | 'delete'

export interface LifecycleMenuInput {
  archived: boolean
  finished: boolean
  hidden: boolean
  /** The viewer's active role on the trip, if they are on it. */
  role: 'organizer' | 'participant' | null | undefined
  isSiteAdmin: boolean
  isCreator: boolean
}

export interface LifecycleMenuEntry {
  key: LifecycleSheet | 'hide'
  icon: IconName
  label: string
}

/** Which entries this person gets. The database checks every one of them again. */
export function lifecycleMenu(m: LifecycleMenuInput): LifecycleMenuEntry[] {
  const manages = m.isSiteAdmin || m.role === 'organizer'
  const out: LifecycleMenuEntry[] = []
  if (m.role && (m.hidden || m.finished || m.archived)) out.push({ key: 'hide', icon: 'hide', label: m.hidden ? 'Show in my list' : 'Hide from my list' })
  if (manages) out.push({ key: 'archive', icon: 'archive', label: m.archived ? 'Unarchive trip' : 'Archive trip' })
  if (m.role) out.push({ key: 'leave', icon: 'leave', label: 'Leave trip' })
  if (m.isSiteAdmin || (m.isCreator && m.role === 'organizer')) out.push({ key: 'delete', icon: 'delete', label: 'Delete trip' })
  return out
}

interface SheetsProps {
  open: LifecycleSheet | null
  setOpen: (sheet: LifecycleSheet | null) => void
  tripId: string
  tripName: string
  archived: boolean
  baseCurrency: string
  userId: string | undefined
  participants: ParticipantWithUser[]
  /** Balances are frozen (the archive sheet's warning about money still owed). */
  frozen?: boolean
  /** The person left or deleted the trip: go to the list. */
  onGone: () => void
}

export function TripLifecycleSheets({ open, setOpen, tripId, tripName, archived, baseCurrency, userId, participants, frozen, onGone }: SheetsProps) {
  const close = () => setOpen(null)
  if (open === 'archive') return <ArchiveTripSheet tripId={tripId} tripName={tripName} archived={archived} baseCurrency={baseCurrency} participants={participants} frozen={frozen} onClose={close} />
  if (open === 'leave' && userId) {
    return <LeaveTripSheet tripId={tripId} tripName={tripName} userId={userId} baseCurrency={baseCurrency} participants={participants} onClose={close} onLeft={onGone} />
  }
  if (open === 'delete') {
    return <DeleteTripSheet tripId={tripId} tripName={tripName} onClose={close} onDeleted={onGone} onArchiveInstead={archived ? undefined : () => setOpen('archive')} />
  }
  return null
}
