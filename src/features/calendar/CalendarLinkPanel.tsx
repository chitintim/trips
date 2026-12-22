import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Button, Modal } from '../../components/ui'
import { deviceZone, formatDeadline } from '../../lib/time'
import { createCalendarLink, googleCalendarUrl, listCalendarLinks, revokeCalendarLink, webcalUrl } from './links'

const KEY = ['calendar-links'] as const
const linkClass = 'inline-flex min-h-11 items-center justify-center rounded-[var(--radius-md)] border border-[var(--border-default)] px-4 text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--surface-sunken)]'

/**
 * One private calendar link: for a trip (`tripId`), or for all my trips (null). The database keeps only a fingerprint of the link, so its address can be shown
 * once, when it is made.
 */
export function CalendarLinkPanel({ tripId, readOnly = false }: { tripId: string | null; readOnly?: boolean }) {
  const queryClient = useQueryClient()
  const links = useQuery({ queryKey: KEY, queryFn: listCalendarLinks })
  const [made, setMade] = useState<{ id: string; url: string } | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [confirmOff, setConfirmOff] = useState(false)
  const [confirmNew, setConfirmNew] = useState(false)

  const current = links.data?.find((l) => l.trip_id === tripId)
  const shown = made && (!links.data || current?.id === made.id) ? made : null
  const what = tripId ? 'your plan for this trip' : 'your plans for all your trips'

  const refresh = () => queryClient.invalidateQueries({ queryKey: KEY })
  const run = async (work: () => Promise<void>) => {
    setMessage(null)
    try {
      await work()
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "That didn't work. Try again.")
    }
    await refresh()
  }
  const make = () => run(async () => {
    setConfirmOff(false)
    setConfirmNew(false)
    setMade(await createCalendarLink(tripId))
  })
  const off = () => run(async () => {
    await revokeCalendarLink(current!.id)
    setMade(null)
    setConfirmOff(false)
    setMessage('The link is off. Calendars using it get no more updates; remove the calendar there too.')
  })
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(shown!.url)
      setMessage('Link copied.')
    } catch {
      setMessage("Couldn't copy. Select the link above and copy it.")
    }
  }

  return (
    <div className="space-y-3 text-sm text-[var(--text-secondary)]">
      <p>
        {tripId ? 'See this trip' : 'See all your trips'} in your own calendar app: your travel, the plan, stays, answer-by dates and your to-dos. It updates by itself. No costs or notes are
        included.
      </p>
      {links.isError && (
        <p role="alert" className="text-[var(--text-primary)]">
          {links.error.message} <Button size="sm" variant="secondary" onClick={() => links.refetch()}>Try again</Button>
        </p>
      )}

      {shown && (
        <div className="space-y-2">
          <label className="block text-xs font-medium text-[var(--text-primary)]">
            Your private link
            <input readOnly value={shown.url} onFocus={(e) => e.currentTarget.select()} className="mt-1 w-full rounded-[var(--radius-md)] border border-[var(--border-default)] bg-[var(--surface-sunken)] px-3 py-2 text-xs text-[var(--text-primary)]" />
          </label>
          <div className="flex flex-wrap gap-2">
            <a className={linkClass} href={webcalUrl(shown.url)}>Add to Apple Calendar</a>
            <a className={linkClass} href={googleCalendarUrl(shown.url)} target="_blank" rel="noopener noreferrer">Add to Google Calendar</a>
            <Button variant="secondary" onClick={copy}>Copy link</Button>
          </div>
          <p>Add it now or keep a copy: for your safety the link can't be shown again.</p>
        </div>
      )}

      {!shown && current && (
        <p className="text-[var(--text-primary)]">
          A link is on, made {formatDeadline(current.created_at, deviceZone())}.{' '}
          {current.last_fetched_at ? `A calendar last read it ${formatDeadline(current.last_fetched_at, deviceZone())}.` : 'No calendar has read it yet.'}
        </p>
      )}

      {links.isSuccess && !current && !shown && !readOnly && <Button onClick={make}>Make my calendar link</Button>}
      {links.isSuccess && !current && readOnly && <p className="text-[var(--text-primary)]">This trip is archived, so a new link can’t be made.</p>}

      {current && !confirmOff && !confirmNew && (
        <div className="flex flex-wrap gap-2">
          {!shown && !readOnly && <Button size="sm" variant="secondary" onClick={() => setConfirmNew(true)}>Make a new link</Button>}
          <Button size="sm" variant="ghost" onClick={() => setConfirmOff(true)}>Turn this link off</Button>
        </div>
      )}
      {current && !shown && !readOnly && !confirmNew && <p>A new link turns the old one off, so a calendar using the old one stops updating.</p>}
      {current && !shown && confirmNew && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[var(--text-primary)]">Make a new link? The old one is turned off.</span>
          <Button size="sm" variant="danger" onClick={make}>Make new link</Button>
          <Button size="sm" variant="secondary" onClick={() => setConfirmNew(false)}>Keep the old one</Button>
        </div>
      )}
      {current && confirmOff && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[var(--text-primary)]">Turn it off? Calendars using it stop updating.</span>
          <Button size="sm" variant="danger" onClick={off}>Turn off</Button>
          <Button size="sm" variant="secondary" onClick={() => setConfirmOff(false)}>Keep it</Button>
        </div>
      )}

      {message && <p role="status" className="text-[var(--text-primary)]">{message}</p>}
      <p className="text-xs">
        Anyone who has the link can see {what}, so don't share it. Google Calendar can take up to a day to show changes; other calendar apps also check on their own timetable.
      </p>
    </div>
  )
}

export function CalendarLinkSheet({ tripId, isOpen, onClose, readOnly }: { tripId: string | null; isOpen: boolean; onClose: () => void; readOnly?: boolean }) {
  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Add to your calendar">
      {isOpen && <CalendarLinkPanel tripId={tripId} readOnly={readOnly} />}
    </Modal>
  )
}
