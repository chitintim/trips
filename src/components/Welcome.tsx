import { USER_PUBLIC_COLUMNS } from '../lib/queries/userColumns'
import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../hooks/useAuth'
import { isDeletedMember } from '../lib/deletedMember'
import { AnyAvatarData, User, Trip } from '../types'
import { Avatar, Button, Card, Skeleton, UserAvatar } from './ui'
import { formatDateRange } from '../lib/time'
import { DATES_UNDECIDED, datesUndecided } from '../lib/tripDates'
import { useStepTitle } from '../features/auth/useStepTitle'
import { TripMark } from '../features/dashboard/components/TripMark'
import type { TripWithCount } from '../lib/queries/useTrip'

interface WelcomeProps {
  firstName: string
  /**
   * Avatar system v2 (UX_REDESIGN.md "Avatar system v2"): whichever of
   * photo/icon/emoji the signup avatar picker produced, resolved the same
   * way as everywhere else via the shared `Avatar` component -- this used
   * to be a bespoke emoji-only renderer that couldn't show a photo or
   * curated icon even though Signup could produce either.
   */
  avatarUrl?: string | null
  avatarData?: AnyAvatarData | null
  tripId?: string | null
  /** Something the person must hear about their account (a password that could not be saved). */
  note?: string | null
  onContinue: () => void
}

interface Participant {
  user_id: string
  /** Null for somebody whose row cannot be read any more. */
  user: User | null
}

/** A first name, or "Someone": never the address. */
const getDisplayName = (person: User) => person.first_name?.trim() || person.full_name?.trim().split(/\s+/)[0] || 'Someone'

export function Welcome({ firstName, avatarUrl, avatarData, tripId, note, onContinue }: WelcomeProps) {
  // This screen replaces the sign-up form: its title takes the focus (review 161 MF4).
  const heading = useStepTitle('welcome')
  const [trip, setTrip] = useState<Trip | null>(null)
  const [participants, setParticipants] = useState<Participant[]>([])
  const [loading, setLoading] = useState(true)
  const [showContent, setShowContent] = useState(false)
  const me = useAuth().user?.id

  useEffect(() => {
    // Fade in animation
    const timer = setTimeout(() => setShowContent(true), 300)

    // Fetch trip and participants if tripId exists
    const fetchTripData = async () => {
      if (!tripId) {
        setLoading(false)
        return
      }

      try {
        // Fetch trip
        const { data: tripData } = await supabase
          .from('trips')
          .select('*')
          .eq('id', tripId)
          .single()

        if (tripData) {
          setTrip(tripData)
        }

        // Fetch other participants (excluding current user)
        // the people on the trip now, without yourself
        const others = supabase
          .from('trip_participants')
          .select(`user_id, user:users(${USER_PUBLIC_COLUMNS})`)
          .eq('trip_id', tripId)
          .eq('active', true)
        const { data: participantsData } = await (me ? others.neq('user_id', me) : others).limit(5)

        if (participantsData) {
          setParticipants((participantsData as unknown as Participant[]).filter((p) => p.user_id !== me && !isDeletedMember(p)))
        }
      } catch (error) {
        console.error('Error fetching trip data:', error)
      } finally {
        setLoading(false)
      }
    }

    fetchTripData()

    return () => clearTimeout(timer)
  }, [tripId, me])

  return (
    <div className="flex min-h-screen items-center justify-center bg-[var(--surface-page)] p-4">
      <div className={`w-full max-w-md transition-opacity duration-300 ${showContent ? 'opacity-100' : 'opacity-0'}`}>
        <Card>
          <Card.Content className="space-y-4 text-center">
            <div className="flex justify-center">
              <Avatar
                size="2xl"
                avatarUrl={avatarUrl}
                avatarData={avatarData}
                alt={firstName || 'Your avatar'}
                fallback={firstName ? firstName.charAt(0) : undefined}
              />
            </div>

            <h1 ref={heading} tabIndex={-1} aria-describedby={note ? 'welcome-note' : undefined} className="break-words text-title text-[var(--text-primary)]">
              Welcome, {firstName}
            </h1>
            {note && (
              <p id="welcome-note" className="break-words text-body text-[var(--text-secondary)]">
                {note}
              </p>
            )}

            {loading ? (
              <div role="status" className="space-y-3">
                <p className="text-body text-[var(--text-secondary)]">Loading your trip details…</p>
                <Skeleton variant="list" lines={2} />
              </div>
            ) : trip ? (
              <>
                <p className="text-body text-[var(--text-secondary)]">You're joining friends on</p>

                <div className="flex items-start gap-3 text-left">
                  <TripMark trip={trip as unknown as TripWithCount} />
                  <div className="min-w-0 flex-1">
                    <h2 className="break-words text-heading text-[var(--text-primary)]">{trip.name}</h2>
                    <p className="break-words text-meta text-[var(--text-muted)]">{trip.location}</p>
                    <p className="text-meta text-[var(--text-muted)]">{datesUndecided(trip) ? DATES_UNDECIDED : formatDateRange(trip.start_date, trip.end_date)}</p>
                  </div>
                </div>

                {participants.some((p) => p.user) && (
                  <div>
                    <p className="mb-3 text-meta font-medium text-[var(--text-secondary)]">You'll be travelling with:</p>
                    <div className="flex flex-wrap justify-center gap-4">
                      {participants.map(({ user_id, user }) =>
                        user ? (
                          <div key={user_id} className="flex max-w-full flex-col items-center gap-1">
                            <UserAvatar avatarData={user} size="sm" alt="" />
                            <span className="break-all text-meta text-[var(--text-secondary)]">{getDisplayName(user)}</span>
                          </div>
                        ) : null
                      )}
                    </div>
                  </div>
                )}
              </>
            ) : (
              <p className="text-body text-[var(--text-secondary)]">Your account has been created.</p>
            )}

            <Button variant="primary" fullWidth onClick={onContinue}>
              Continue
            </Button>
          </Card.Content>
        </Card>
      </div>
    </div>
  )
}
