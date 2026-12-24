import { formatDateRange, tripToday } from '../lib/time'
import { DATES_UNDECIDED, datesUndecided } from '../lib/tripDates'
import { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { Modal, Button, Badge, Banner, Card, EmptyState, Row, Skeleton } from './ui'
import { MetaText } from './ui/MetaText'
import { supabase } from '../lib/supabase'
import { Trip, User } from '../types'
import { getTripStatusBadgeVariant, getTripStatusLabel, getTripTiming } from '../lib/tripStatus'

interface ViewUserTripsModalProps {
  isOpen: boolean
  onClose: () => void
  user: User
}

interface TripWithRole extends Trip {
  role: 'organizer' | 'participant'
}

export function ViewUserTripsModal({
  isOpen,
  onClose,
  user,
}: ViewUserTripsModalProps) {
  const navigate = useNavigate()
  const [trips, setTrips] = useState<TripWithRole[]>([])
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (isOpen) {
      fetchUserTrips()
    }
  }, [isOpen, user.id])

  const fetchUserTrips = async () => {
    setLoading(true)
    setFailed(false)

    // Fetch trips where user is a participant
    const { data, error } = await supabase
      .from('trip_participants')
      .select(`
        role,
        trip:trip_id (*)
      `)
      .eq('user_id', user.id)

    if (!error && data) {
      // Transform the data to include role
      const tripsWithRole = data
        .map((item: any) => ({
          ...item.trip,
          role: item.role,
        }))
        .filter((trip: any) => trip.id) // Filter out null trips

      setTrips(tripsWithRole)
    }
    setFailed(!!error)

    setLoading(false)
  }

  const handleViewTrip = (tripId: string) => {
    navigate(`/${tripId}`)
    onClose()
  }

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={`${user.full_name || user.email}'s Trips`}
      size="lg"
    >
      {loading ? (
        <Skeleton variant="list" lines={3} />
      ) : failed ? (
        <Banner tone="danger" role="alert" action={<Button type="button" variant="secondary" size="sm" onClick={() => void fetchUserTrips()}>Try again</Button>}>
          Couldn't load their trips.
        </Banner>
      ) : trips.length === 0 ? (
        <EmptyState title={`${user.full_name || user.email} hasn't been added to any trips yet.`} />
      ) : (
        <Card noPadding className="-mx-[16px]">
          {trips.map((trip) => {
            // Dates still being chosen are a placeholder: not shown, and not counted down to.
            const undecided = datesUndecided(trip)
            const timing = undecided ? null : getTripTiming(trip.start_date, trip.end_date, tripToday(trip))
            return (
              <Row
                key={trip.id}
                title={trip.name}
                meta={<MetaText parts={[trip.location, undecided ? DATES_UNDECIDED : formatDateRange(trip.start_date, trip.end_date), trip.role === 'organizer' ? 'Organiser' : 'Member', timing?.label]} />}
                trailing={<Badge variant={getTripStatusBadgeVariant(trip.status)}>{getTripStatusLabel(trip.status)}</Badge>}
                onClick={() => handleViewTrip(trip.id)}
              />
            )
          })}
        </Card>
      )}
    </Modal>
  )
}
