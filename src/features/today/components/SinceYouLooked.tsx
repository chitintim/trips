import { useEffect, useMemo, useReducer, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { Button, Card, Modal, Row, Section } from '../../../components/ui'
import { focusThing } from '../../../components/ui/focusThing'
import { useAuth } from '../../../hooks/useAuth'
import { useParticipants } from '../../../lib/queries/useTrip'
import { useSections, useVotes } from '../../../lib/queries/usePlanning'
import { useTimeline } from '../../../lib/queries/useTimeline'
import { useBookings } from '../../../lib/queries/useBookings'
import { useExpenses } from '../../../lib/queries/useExpenses'
import { useSettlements } from '../../../lib/queries/useSettlements'
import { useNotes } from '../../../lib/queries/useNotes'
import { queryClient } from '../../../lib/queries/queryClient'
import { useSavedCopyAt } from '../../../lib/offline/savedCopy'
import { deviceZone, diffDays, formatDateLong, formatDateShort, formatInstantTime, todayInZone, useTodayLocal, useTripToday } from '../../../lib/time'
import { expensePath } from '../../../lib/share/tripLinks'
import { NoteCard } from '../../notes'
import { NEW_AFTER_MS, applyOwnChange, buildPicture, diffPictures, type Change, type TripPicture } from '../lib/tripDiff'
import { hasSeen, onOwnChange, ownChangePending, readSeen, seenKey, watchOwnChanges, writeSeen } from './SinceYouLooked.store'
import type { Trip } from '../../../types'

const SHOWN = 5

// From the moment the trip's screens are loaded, so that a change made before Today was ever opened is watched too.
watchOwnChanges(queryClient)

/** What this visit is compared with. `baseline` null: nothing to list (first visit, back too soon, dismissed, or storage that will not keep it). */
interface Visit {
  key: string
  baseline: TripPicture | null
  since: number
}

/** A row that was tapped leads away and back: that is still the same visit, so the list is there again. Kept in memory only. */
const held = new Map<string, Visit & { at: number }>()

/** "09:12", "yesterday", "Tuesday", "3 Jan". */
function sinceWords(at: number, today: string): string {
  const zone = deviceZone()
  const day = todayInZone(new Date(at), zone)
  const ago = diffDays(day, today) ?? 0
  if (ago <= 0) return formatInstantTime(new Date(at), zone)
  if (ago === 1) return 'yesterday'
  return ago < 7 ? formatDateLong(day).split(' ')[0] : formatDateShort(day)
}

/** "New since Tuesday": what changed on the trip since this phone last showed it. Draws nothing when there is nothing. */
export function SinceYouLooked({ trip }: { trip: Trip }) {
  const { user } = useAuth()
  const client = useQueryClient()
  const navigate = useNavigate()
  const savedCopyAt = useSavedCopyAt()
  const participants = useParticipants(trip.id)
  const sections = useSections(trip.id)
  const votes = useVotes(trip.id)
  const events = useTimeline(trip.id)
  const bookings = useBookings(trip.id)
  const expenses = useExpenses(trip.id)
  const settlements = useSettlements(trip.id)
  const notes = useNotes(trip.id)
  const queries = [participants, sections, votes, events, bookings, expenses, settlements, notes]
  const loaded = !!user && savedCopyAt === null && queries.every((q) => q.data !== undefined)
  // Only an answer that has just arrived is remembered as seen: not one whose refresh failed, nor one still on its way.
  const fresh = loaded && queries.every((q) => q.isSuccess && !q.isFetching)
  const today = useTripToday(trip)
  const deviceToday = useTodayLocal()

  const current = useMemo(
    () =>
      loaded && user
        ? buildPicture({
            userId: user.id,
            trip,
            participants: participants.data,
            sections: sections.data,
            votes: votes.data,
            events: events.data,
            bookings: bookings.data,
            expenses: expenses.data?.expenses,
            settlements: settlements.data,
            notes: notes.data,
          })
        : null,
    [loaded, user, trip, participants.data, sections.data, votes.data, events.data, bookings.data, expenses.data, settlements.data, notes.data]
  )

  const key = user ? seenKey(user.id, trip.id) : ''
  const [visit, setVisit] = useState<Visit | null>(null)
  const [all, setAll] = useState(false)
  const [noteId, setNoteId] = useState<string | null>(null)
  const [, redraw] = useReducer((n: number) => n + 1, 0)
  const tapped = useRef(false)

  useEffect(() => {
    watchOwnChanges(client)
    return onOwnChange((change) => {
      if (change && change.tripId === trip.id) {
        setVisit((v) => (v?.baseline ? { ...v, baseline: applyOwnChange(v.baseline, change.before, change.after) } : v))
        const kept = held.get(key)
        if (kept?.baseline) held.set(key, { ...kept, baseline: applyOwnChange(kept.baseline, change.before, change.after) })
      }
      redraw()
    })
  }, [client, trip.id, key])

  // The visit starts once, with everything read and nothing on its way.
  const started = visit?.key === key
  useEffect(() => {
    if (started || !fresh || !current) return
    const now = Date.now()
    const kept = held.get(key)
    held.delete(key)
    if (kept && hasSeen(key) && now - kept.at < NEW_AFTER_MS) {
      setVisit(kept)
      return
    }
    const seen = readSeen(key)
    if (!seen) {
      writeSeen(key, { at: now, picture: current })
      setVisit({ key, baseline: null, since: now })
      return
    }
    // Writing it back proves the device can still keep one; if not, the list never shows (it could never be put away).
    const compare = now - seen.at >= NEW_AFTER_MS && writeSeen(key, seen)
    setVisit({ key, baseline: compare ? seen.picture : null, since: seen.at })
  }, [started, fresh, current, key])

  // What Today last showed, for the picture taken on leaving. Nothing is taken from a saved copy, a failed read, or data still on its way.
  const latest = useRef<{ key: string; picture: TripPicture; baseline: TripPicture | null; since: number } | null>(null)
  latest.current = started && fresh && current ? { key, picture: current, baseline: visit.baseline, since: visit.since } : null

  useEffect(() => {
    let hiddenAt = 0
    const leave = () => {
      const now = latest.current
      // Only over a picture that is there: after signing out has wiped it, it is not written again.
      if (now && !ownChangePending() && hasSeen(now.key)) writeSeen(now.key, { at: Date.now(), picture: now.picture })
    }
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        hiddenAt = Date.now()
        leave()
      } else if (hiddenAt && Date.now() - hiddenAt >= NEW_AFTER_MS) {
        // The app was left open in a pocket: coming back is a new visit.
        setVisit(null)
      }
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      const now = latest.current
      if (now && tapped.current) held.set(now.key, { key: now.key, baseline: now.baseline, since: now.since, at: Date.now() })
      leave()
    }
  }, [])

  const lastRows = useRef<Change[]>([])
  const rows = useMemo(
    () => (started && visit.baseline && current && user ? diffPictures(visit.baseline, current, { userId: user.id, today }) : []),
    [started, visit, current, user, today]
  )
  if (!ownChangePending()) lastRows.current = rows
  const shown = loaded ? lastRows.current : []

  if (!started || shown.length === 0) return null

  /** The first of the rows that were folded away. */
  const showMore = (button: HTMLElement) => {
    const card = button.closest('section')
    flushSync(() => setAll(true))
    focusThing(card?.querySelectorAll<HTMLElement>('[data-testid="since-row"] button')[SHOWN])
  }

  const gotIt = (button: HTMLElement) => {
    // The whole list goes: on to the next thing on the page, taken before it does.
    const list = button.closest('section')
    let after = list?.nextElementSibling ?? null
    while (after && !after.querySelector('h2, h3, button, a[href]')) after = after.nextElementSibling
    focusThing(after?.querySelector<HTMLElement>('h2, h3') ?? after?.querySelector<HTMLElement>('button, a[href]') ?? document.querySelector<HTMLElement>('main'))
    held.delete(key)
    tapped.current = false
    if (current) writeSeen(key, { at: Date.now(), picture: current })
    setVisit({ key, baseline: null, since: Date.now() })
    lastRows.current = []
  }

  const open = (change: Change) => {
    const to = change.open
    if (to.kind === 'note') {
      setNoteId(to.id)
      return
    }
    tapped.current = true
    if (to.kind === 'item') navigate({ search: `?open=item:${to.id}` })
    else if (to.kind === 'question') navigate({ search: `?open=question:${to.id}` })
    else if (to.kind === 'payment') navigate({ search: `?open=payment:${to.id}` })
    else if (to.kind === 'expense') navigate(expensePath(trip.id, to.id))
    else navigate(`/${trip.id}/${to.kind}`)
  }

  const note = noteId ? notes.data?.find((n) => n.id === noteId) : undefined

  return (
    <Section title={`New since ${sinceWords(visit.since, deviceToday)}`}>
      <Card noPadding>
        {(all ? shown : shown.slice(0, SHOWN)).map((c) => (
          <Row key={c.key} data-testid="since-row" title={c.text} onClick={() => open(c)} />
        ))}
        <div className="inset-line flex flex-wrap items-center justify-between gap-2 px-2 py-2">
          {!all && shown.length > SHOWN ? (
            <Button size="sm" variant="quiet" onClick={(e) => showMore(e.currentTarget)}>
              Show {shown.length - SHOWN} more
            </Button>
          ) : (
            <span />
          )}
          <Button size="sm" variant="quiet" onClick={(e) => gotIt(e.currentTarget)}>
            Got it
          </Button>
        </div>
      </Card>
      {note && (
        <Modal isOpen onClose={() => setNoteId(null)} size="md" title="Note">
          <NoteCard note={note} canDelete={false} onDelete={() => undefined} />
        </Modal>
      )}
    </Section>
  )
}
