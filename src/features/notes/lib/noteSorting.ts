/**
 * Pure sorting/formatting logic for the Notes tab, extracted so the
 * "announcements pinned to top" ordering and relative-time display are
 * independently testable without mounting React.
 */
import { formatDate, formatDateShort } from '../../../lib/time/format'
import { deviceZone, todayInZone } from '../../../lib/time/zones'
import type { NoteType, TripNoteWithUser } from '../../../types'

/**
 * Sort notes for display: announcements first (each group internally
 * newest-first), then every other note type newest-first. Stable within
 * each bucket — assumes the input is already newest-first (as the
 * `useNotes` query orders by created_at desc).
 */
export function sortNotesForDisplay<T extends Pick<TripNoteWithUser, 'note_type'>>(notes: T[]): T[] {
  const announcements = notes.filter((n) => n.note_type === 'announcement')
  const rest = notes.filter((n) => n.note_type !== 'announcement')
  return [...announcements, ...rest]
}

/** Relative "Xm ago" / "Xh ago" / "Xd ago" / date fallback, matching legacy TripNotesSection behavior. */
export function formatRelativeTime(timestamp: string, now: Date = new Date()): string {
  const date = new Date(timestamp)
  const diffMs = now.getTime() - date.getTime()
  const diffMins = Math.floor(diffMs / 60000)
  const diffHours = Math.floor(diffMs / 3600000)
  const diffDays = Math.floor(diffMs / 86400000)

  if (diffMins < 1) return 'Just now'
  if (diffMins < 60) return `${diffMins}m ago`
  if (diffHours < 24) return `${diffHours}h ago`
  if (diffDays < 7) return `${diffDays}d ago`

  const day = todayInZone(date, deviceZone())
  return day.slice(0, 4) === todayInZone(now, deviceZone()).slice(0, 4) ? formatDateShort(day) : formatDate(day)
}

export interface NoteTypeStyle {
  label: string
}

/** Inside a trip these are all notes: the pinned kind is never called an announcement (docs/GLOSSARY.md, that is the site-wide one). */
export const NOTE_TYPE_CONFIG: Record<NoteType, NoteTypeStyle> = {
  announcement: { label: 'Pinned' },
  note: { label: 'Note' },
  reminder: { label: 'Reminder' },
  question: { label: 'Discussion' },
  info: { label: 'Info' },
}

export const NOTE_CONTENT_MAX_LENGTH = 1000
