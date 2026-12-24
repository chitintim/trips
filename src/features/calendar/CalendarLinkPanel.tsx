import { loadView } from '../../lib/queries/loadView'
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Banner, Button, Input, Modal, Skeleton } from '../../components/ui'
import { OUTLINED_LINK } from '../../components/ui/Button/linkStyles'
import { deviceZone, formatDeadline } from '../../lib/time'
import { createCalendarLink, googleCalendarUrl, listCalendarLinks, revokeCalendarLink, webcalUrl } from './links'
import { friendlyMessage } from '../../lib/errors/friendlyError'

const KEY = ['calendar-links'] as const
const NEW_LINK_WARNING = 'A new link turns the old one off, so a calendar using the old one stops updating.'
// While loading, the likely words and buttons take their room unseen. CSS draws them, so they are not in the page's text a second time.
const UNSEEN_WORDS = 'before:content-[attr(data-words)]'
const BUTTON_ROOM = 'flex min-h-12 items-center px-4 py-3 text-body font-semibold'
// One button to a line, 24px apart.
const LINK_BUTTONS = 'flex flex-col items-center gap-6'

/**
 * One private calendar link: for a trip (`tripId`), or for all my trips (null). The database keeps only a fingerprint of the link, so its address can be shown
 * once, when it is made.
 */
export function CalendarLinkPanel({
  tripId,
  readOnly = false,
  frame = (body, footer) => (
    <div className="space-y-4">
      {body}
      {footer}
    </div>
  ),
}: {
  tripId: string | null
  readOnly?: boolean
  /** Where the words and the buttons go: a sheet pins the buttons under the words. */
  frame?: (body: ReactNode, footer: ReactNode) => ReactNode
}) {
  const queryClient = useQueryClient()
  const links = useQuery({ queryKey: KEY, queryFn: listCalendarLinks })
  const [made, setMade] = useState<{ id: string; url: string } | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [confirmOff, setConfirmOff] = useState(false)
  const [confirmNew, setConfirmNew] = useState(false)

  const current = links.data?.find((l) => l.trip_id === tripId)
  const shown = made && (!links.data || current?.id === made.id) ? made : null
  const what = tripId ? 'your plan for this trip' : 'your plans for all your trips'

  // The room the loading state took is kept, so the sheet does not shrink under a thumb when the answer is "no link yet" (shorter than the guess).
  const bodyRef = useRef<HTMLDivElement>(null)
  const footRef = useRef<HTMLDivElement>(null)
  const [floor, setFloor] = useState<{ body?: number; foot?: number }>({})
  useLayoutEffect(() => {
    if (links.isPending) setFloor({ body: bodyRef.current?.offsetHeight, foot: footRef.current?.offsetHeight })
  }, [links.isPending])

  const refresh = () => queryClient.invalidateQueries({ queryKey: KEY })
  const run = async (work: () => Promise<void>) => {
    setMessage(null)
    try {
      await work()
    } catch (e) {
      setMessage(friendlyMessage(e))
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

  const body = (
    <div ref={bodyRef} style={{ minHeight: floor.body }} className="space-y-4 text-body text-[var(--text-secondary)]">
      <p>
        {tripId ? 'See this trip' : 'See all your trips'} in your own calendar app: your travel, the plan, stays, answer-by dates and your to-dos. It updates by itself. No costs or notes are
        included.
      </p>
      {loadView(links) === 'failed' && links.error && (
        <Banner tone="danger" role="alert" action={<Button type="button" size="sm" variant="secondary" onClick={() => links.refetch()}>Try again</Button>}>
          {friendlyMessage(links.error)}
        </Banner>
      )}

      {links.isPending && (
        // The words that will most likely stand here, unseen, hold their exact room, so the sheet does not move when the answer comes.
        <div className="relative">
          <div aria-hidden="true" className="invisible space-y-4">
            <p className={`font-medium ${UNSEEN_WORDS}`} data-words={`A link is on, made ${formatDeadline(new Date().toISOString(), deviceZone())}. No calendar has read it yet.`} />
            {!readOnly && <p className={UNSEEN_WORDS} data-words={NEW_LINK_WARNING} />}
          </div>
          <Skeleton variant="text" lines={2} className="absolute inset-x-0 top-1" />
        </div>
      )}

      {shown && (
        <div className="space-y-3">
          <Input label="Your private link" readOnly value={shown.url} onFocus={(e) => e.currentTarget.select()} />
          <div className="flex flex-wrap gap-2">
            <a className={OUTLINED_LINK} href={webcalUrl(shown.url)}>Add to Apple Calendar</a>
            <a className={OUTLINED_LINK} href={googleCalendarUrl(shown.url)} target="_blank" rel="noopener noreferrer">Add to Google Calendar</a>
            <Button type="button" variant="secondary" onClick={copy}>Copy link</Button>
          </div>
          <p>Add it now or keep a copy: for your safety the link can't be shown again.</p>
        </div>
      )}

      {!shown && current && (
        <p className="font-medium text-[var(--text-primary)]">
          A link is on, made {formatDeadline(current.created_at, deviceZone())}.{' '}
          {current.last_fetched_at ? `A calendar last read it ${formatDeadline(current.last_fetched_at, deviceZone())}.` : 'No calendar has read it yet.'}
        </p>
      )}

      {links.data !== undefined && !current && readOnly && <p className="text-[var(--text-primary)]">This trip is archived, so a new link can’t be made.</p>}
      {current && !shown && !readOnly && !confirmNew && <p>{NEW_LINK_WARNING}</p>}

      {message && <p role="status" className="font-medium text-[var(--text-primary)]">{message}</p>}
      <p className="text-pretty text-body">
        Anyone who has the link can see {what}, so don't share it. Google Calendar can take up to a day to show changes; other calendar apps also check on their own timetable.
      </p>
    </div>
  )

  let footer: ReactNode
  if (links.isPending) {
    footer = (
      <div className="relative">
        <div aria-hidden="true" className={`invisible ${LINK_BUTTONS}`}>
          {!readOnly && <span className={`${BUTTON_ROOM} border ${UNSEEN_WORDS}`} data-words="Make a new link" />}
          <div className="flex w-full justify-center border-t border-transparent pt-4">
            <span className={`${BUTTON_ROOM} ${UNSEEN_WORDS}`} data-words="Turn this link off" />
          </div>
        </div>
        <Skeleton variant="card" height="100%" className="absolute inset-0" aria-hidden="true" />
      </div>
    )
  } else if (current && confirmNew && !shown) {
    footer = (
      <div className="space-y-3">
        <p className="text-body font-medium text-[var(--text-primary)]">Make a new link? The old one is turned off.</p>
        <div className="flex flex-wrap gap-3">
          <Button type="button" variant="secondary" fullWidth onClick={() => setConfirmNew(false)}>Keep the old one</Button>
          <Button type="button" variant="danger" fullWidth onClick={make}>Make new link</Button>
        </div>
      </div>
    )
  } else if (current && confirmOff) {
    footer = (
      <div className="space-y-3">
        <p className="text-body font-medium text-[var(--text-primary)]">Turn it off? Calendars using it stop updating.</p>
        <div className="flex flex-wrap gap-3">
          <Button type="button" variant="secondary" fullWidth onClick={() => setConfirmOff(false)}>Keep it</Button>
          <Button type="button" variant="danger" fullWidth onClick={off}>Turn off</Button>
        </div>
      </div>
    )
  } else if (current) {
    footer = (
      // Turning the link off is last, on its own line under a rule, so it is not tapped by mistake for making a new one.
      <div className={LINK_BUTTONS}>
        {!shown && !readOnly && <Button write type="button" variant="secondary" onClick={() => setConfirmNew(true)}>Make a new link</Button>}
        <div data-destructive="" className="flex w-full justify-center border-t border-[var(--border-subtle)] pt-4">
          <Button write type="button" variant="danger-quiet" onClick={() => setConfirmOff(true)}>Turn this link off</Button>
        </div>
      </div>
    )
  } else if (links.data !== undefined && !shown && !readOnly) {
    footer = <Button type="button" variant="primary" fullWidth onClick={make}>Make my calendar link</Button>
  }

  return frame(
    body,
    footer && (
      <div ref={footRef} style={{ minHeight: floor.foot }}>
        {footer}
      </div>
    ),
  )
}

export function CalendarLinkSheet({ tripId, isOpen, onClose, readOnly }: { tripId: string | null; isOpen: boolean; onClose: () => void; readOnly?: boolean }) {
  if (!isOpen) return null
  return (
    <CalendarLinkPanel
      tripId={tripId}
      readOnly={readOnly}
      frame={(body, footer) => (
        <Modal isOpen onClose={onClose} title="Add to your calendar" footer={footer}>
          {body}
        </Modal>
      )}
    />
  )
}
