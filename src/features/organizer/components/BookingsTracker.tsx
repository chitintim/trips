import { useMemo, useState } from 'react'
import { Badge, Button, Card, EmptyState, Row, Section, Skeleton, formatDeadlineLabel } from '../../../components/ui'
import { useBookings, type Booking } from '../../../lib/queries/useBookings'
import { usePlaces } from '../../../lib/queries/usePlaces'
import { BookingEditorSheet } from './BookingEditorSheet'
import { formatMoney } from '../../../lib/money'
import { formatDayMonth } from '../../../lib/todos/copy'
import { zoneOfTrip } from '../lib/tripClock'
import { sortBookings } from '../lib/bookingList'
import type { Trip } from '../../../types'

const DAY_MS = 24 * 60 * 60 * 1000

export interface BookingsTrackerProps {
  trip: Trip
}

/**
 * Bookings (plan §9): everything the group has booked, free-cancellation
 * deadlines first, plus the create / edit sheet with its auto-create linking.
 */
export function BookingsTracker({ trip }: BookingsTrackerProps) {
  const { data: bookings, isLoading, isError, refetch } = useBookings(trip.id)
  const { data: places } = usePlaces(trip.id)
  const [editorOpen, setEditorOpen] = useState(false)
  const [editing, setEditing] = useState<Booking | null>(null)
  const [editorKey, setEditorKey] = useState(0)

  const placesById = useMemo(() => new Map((places ?? []).map((p) => [p.id, p])), [places])
  const sorted = useMemo(() => sortBookings(bookings ?? [], Date.now()), [bookings])
  const zone = zoneOfTrip(trip)

  const openCreate = () => {
    setEditing(null)
    setEditorKey((k) => k + 1)
    setEditorOpen(true)
  }
  const openEdit = (booking: Booking) => {
    setEditing(booking)
    setEditorKey((k) => k + 1)
    setEditorOpen(true)
  }

  if (isLoading) return <Skeleton variant="list" lines={4} />

  const row = (booking: Booking) => {
    const cancelled = booking.status === 'cancelled'
    const deadline = !cancelled && booking.cancellation_deadline ? booking.cancellation_deadline : null
    const left = deadline ? new Date(deadline).getTime() - Date.now() : null
    const deadlineText =
      deadline && left !== null
        ? left <= 0
          ? 'Free cancellation has ended'
          : `Free cancellation until ${formatDayMonth(deadline, zone)}, ${formatDeadlineLabel(deadline, 'cancellation')}`
        : null
    const place = booking.place_id ? placesById.get(booking.place_id) : undefined
    const details = [
      cancelled ? 'Cancelled' : booking.status === 'paid' ? 'Paid' : null,
      booking.amount != null ? formatMoney(booking.amount, booking.currency || trip.base_currency || 'GBP', { mode: 'exact' }) : null,
      booking.vendor,
      booking.confirmation_ref ? `ref ${booking.confirmation_ref}` : null,
      booking.booking_date ? formatDayMonth(booking.booking_date) : null,
      booking.refundable ? 'refundable' : null,
      place?.name,
    ]
      .filter(Boolean)
      .join(' · ')
    return (
      <Row
        key={booking.id}
        title={booking.title}
        meta={
          deadlineText ? (
            <>
              <span className={left !== null && left > 0 && left <= 7 * DAY_MS ? 'block text-[var(--text-warn)]' : 'block'}>{deadlineText}</span>
              {details && <span className="block">{details}</span>}
            </>
          ) : (
            details || undefined
          )
        }
        trailing={cancelled ? undefined : <Badge variant="success">Booked</Badge>}
        aria-haspopup="dialog"
        onClick={() => openEdit(booking)}
      />
    )
  }

  return (
    <div>
      {isError && !bookings ? (
        <EmptyState
          title="Couldn't load the bookings"
          description="Check your connection and try again."
          action={
            <Button variant="secondary" onClick={() => void refetch()}>
              Try again
            </Button>
          }
        />
      ) : sorted.length === 0 ? (
        <EmptyState
          title="No bookings yet."
          description="Keep confirmation numbers, amounts and free-cancellation deadlines in one place."
          action={
            <Button variant="secondary" onClick={openCreate}>
              Track your first booking
            </Button>
          }
        />
      ) : (
        <Section
          level={3}
          title="Bookings"
          count={sorted.length}
          action={
            <Button size="sm" variant="secondary" onClick={openCreate}>
              Track booking
            </Button>
          }
        >
          {/* 8px under the heading's button. */}
          <Card noPadding className="mt-2">{sorted.map(row)}</Card>
        </Section>
      )}

      <BookingEditorSheet
        key={editorKey}
        isOpen={editorOpen}
        onClose={() => setEditorOpen(false)}
        trip={trip}
        booking={editing}
        place={editing?.place_id ? placesById.get(editing.place_id) : undefined}
      />
    </div>
  )
}
