import { useState } from 'react'
import { Button, Modal, SheetFooter, Skeleton } from '../../../components/ui'
import { useParticipants } from '../../../lib/queries/useTrip'
import { useBookings } from '../../../lib/queries/useBookings'
import { useTimeline } from '../../../lib/queries/useTimeline'
import { formatDateRange, zoneName } from '../../../lib/time'
import { moveImpact, rangePair, type Dates, type MoveImpact } from '../lib/moveTrip'
import { nameList } from '../lib/reminderText'
import type { Trip } from '../../../types'

export interface MoveTripSheetProps {
  trip: Trip
  /** The trip's dates as stored now, and as the form has them. Equal when only the time zone changes. */
  was: Dates
  next: Dates
  /** The new time zone, when only the zone changes. */
  zone: string
  pending: boolean
  onMove: (askAgain: boolean) => void
  onKeep: () => void
}

const SHOWN_ITEMS = 5

/** What has been agreed and would be touched, read live. Null until everything is loaded. */
function useImpact(trip: Trip, next: Dates) {
  const people = useParticipants(trip.id)
  const bookings = useBookings(trip.id)
  const events = useTimeline(trip.id)
  const impact: MoveImpact | null = people.data && bookings.data && events.data ? moveImpact(next, people.data, bookings.data, events.data) : null
  const failed = [people, bookings, events].some((q) => q.isError && !q.data)
  const reread = async (): Promise<MoveImpact | null> => {
    // with no signal a read would wait for ever: the save itself then says it failed
    if (!navigator.onLine) return null
    const [p, b, e] = await Promise.all([people.refetch(), bookings.refetch(), events.refetch()])
    return p.data && b.data && e.data ? moveImpact(next, p.data, b.data, e.data) : null
  }
  return { impact, failed, reread }
}

/**
 * Before a trip people have said yes to is moved: who, and what is left on the old days. Nothing is moved by itself. If somebody replies, or a booking
 * or plan item changes, while this is open, it counts again and the save asks once more.
 */
export function MoveTripSheet({ trip, was, next, zone, pending, onMove, onKeep }: MoveTripSheetProps) {
  const { impact, failed, reread } = useImpact(trip, next)
  const [askAgain, setAskAgain] = useState(false)
  const [changed, setChanged] = useState(false)
  const [checking, setChecking] = useState(false)
  const datesMove = was.start !== next.start || was.end !== next.end
  const old = datesMove ? rangePair(next, was).was : formatDateRange(was.start, was.end)

  const move = async () => {
    setChecking(true)
    try {
      const fresh = await reread()
      if (fresh && JSON.stringify(fresh) !== JSON.stringify(impact)) {
        setChanged(true)
        return
      }
      onMove(askAgain && !!trip.confirmation_enabled)
    } finally {
      setChecking(false)
    }
  }

  const line = (heading: string, names: ReadonlyArray<string>, detail?: string) => (
    <div>
      <p className="text-body text-[var(--text-primary)]">{heading}</p>
      {(detail ?? names.length > 0) && <p className="break-words text-meta text-[var(--text-muted)]">{detail ?? nameList(names)}</p>}
    </div>
  )
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

  return (
    <Modal isOpen onClose={onKeep} title={datesMove ? 'Move the trip?' : 'Change the time zone?'} size="md">
      {!impact ? (
        failed ? (
          <p className="text-body text-[var(--text-primary)]">Couldn&apos;t check who this touches. Check your connection and try again.</p>
        ) : (
          <Skeleton variant="list" lines={4} />
        )
      ) : (
        <div className="space-y-3">
          {changed && (
            <p role="alert" className="text-meta text-[var(--text-warn)]">
              Something changed just now. Check again.
            </p>
          )}
          {line(
            impact.going.length > 0
              ? `${plural(impact.going.length, 'person', 'people')} said yes to ${old}`
              : `${plural(impact.replied, 'person has', 'people have')} replied about ${old}`,
            impact.going
          )}
          {impact.bookings.length > 0 &&
            line(`${plural(impact.bookings.length, 'booking is', 'bookings are')} outside the new dates:`, impact.bookings)}
          {impact.travellers.length > 0 && line(plural(impact.travellers.length, 'person has entered travel', 'people have entered travel'), impact.travellers)}
          {impact.planItems.length > 0 &&
            line(
              `${plural(impact.planItems.length, 'thing on the plan is', 'things on the plan are')} outside the new dates`,
              impact.planItems,
              impact.planItems.length > SHOWN_ITEMS
                ? `${impact.planItems.slice(0, SHOWN_ITEMS).join(', ')} and ${impact.planItems.length - SHOWN_ITEMS} more`
                : undefined
            )}
          <p className="text-body text-[var(--text-secondary)]">
            Bookings and the plan stay on their days.{datesMove ? '' : ` Plan times stay as typed, on the ${zoneName(zone)} clock.`}
          </p>
          {trip.confirmation_enabled && (
            <label className="flex min-h-11 cursor-pointer items-center gap-3">
              <input type="checkbox" checked={askAgain} onChange={(e) => setAskAgain(e.target.checked)} className="h-6 w-6 shrink-0 accent-[var(--action)]" />
              <span className="text-body text-[var(--text-primary)]">Ask everyone to reply again</span>
            </label>
          )}
        </div>
      )}
      <SheetFooter>
        <div className="space-y-2">
          <Button write fullWidth disabled={!impact} isLoading={pending || checking} onClick={() => void move()}>
            {datesMove ? 'Move the trip' : 'Change the time zone'}
          </Button>
          <Button fullWidth variant="secondary" disabled={pending} onClick={onKeep}>
            {datesMove ? 'Keep the old dates' : 'Keep the old time zone'}
          </Button>
        </div>
      </SheetFooter>
    </Modal>
  )
}
