// one-primary: "Open the trip", "Join this trip" signed in and "Join this trip" signed out never show together
import { fetchInvitationPreview } from './lib/invitationPreview'
import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../hooks/useAuth'
import { useCurrentUserRow } from '../../lib/queries'
import { Banner, Button, Card, Skeleton } from '../../components/ui'
import { formatMoney } from '../../lib/money'
import { formatDateRange, formatDay, isYmd } from '../../lib/time'
import { useSubmitGuard } from '../../lib/submitGuard'
import { acceptInvitation, InvitationRefused } from './lib/acceptInvitation'
import { invitationMessage } from './lib/plainText'
import { CONTACTS_LOCKED } from '../../lib/contactsLocked'
import { clearPendingSignup, readPendingSignup } from './lib/finalizeSignup'
import { useRefreshIfStale } from './lib/useRefreshIfStale'
import { PublicShell } from './PublicShell'
import { JoinFoot, OrganiserMessage } from './JoinParts'
import { TripMark } from '../dashboard/components/TripMark'
import { DATES_UNDECIDED } from '../../lib/tripDates'
import type { TripWithCount } from '../../lib/queries/useTrip'
import { INLINE_LINK, OUTLINED_LINK, PLAIN_LINK } from './linkStyles'


/** How long "are they already on it?" may hold the button back. */
const MEMBERSHIP_WAIT_MS = 4_000

/**
 * Is this signed-in person already on the trip? The preview's accent_seed is the trip's id, and a person can only read
 * participant rows of trips they are on. Any failure counts as "no": the join button is safe to press either way.
 */
async function isOnTrip(tripId: string, userId: string): Promise<boolean> {
  try {
    const { data, error } = await supabase.from('trip_participants').select('user_id').eq('trip_id', tripId).eq('user_id', userId).eq('active', true).limit(1)
    return !error && Array.isArray(data) && data.length > 0
  } catch {
    return false
  }
}

/**
 * PUBLIC trip teaser for invitation links (UX_REDESIGN Part 2 "Invite →
 * join funnel"): /join/:code shows what you're being invited to BEFORE
 * signup — the trip's date tile, dates, cost band, who's-in count
 * and the organizer's name — then hands off to /signup with the code
 * pre-filled. Invalid/used/expired codes get a friendly dead-end, never a
 * crash.
 *
 * Returning users (already authenticated, e.g. they signed in via the
 * "Sign in first" link below and were carried back here by
 * postLoginRedirect) skip signup entirely and get a one-tap join instead --
 * see `handleJoinAsAuthenticated`.
 */
export function JoinTrip() {
  const { code = '' } = useParams<{ code: string }>()
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const { user, session } = useAuth()
  const { data: profile } = useCurrentUserRow(user?.id)
  const [joining, setJoining] = useState(false)
  const guard = useSubmitGuard()
  const [joinError, setJoinError] = useState<string | null>(null)

  useRefreshIfStale()

  const { data: preview, isLoading } = useQuery({
    queryKey: ['invitationPreview', code.toUpperCase()],
    queryFn: () => fetchInvitationPreview(code),
    enabled: code.length > 0,
    retry: false,
    staleTime: 60_000,
  })

  const tripId = preview?.accent_seed
  const membership = useQuery({
    queryKey: ['invitationMembership', tripId, user?.id],
    queryFn: () => isOnTrip(tripId!, user!.id),
    enabled: !!tripId && !!user && !!session,
    retry: false,
  })

  // Neither question may hold the button back for long. A sign-in that is stored but cannot be renewed gives a person and no session: joining
  // would be refused, so the way on is to sign in. A slow answer to "am I on it?" counts as no: joining is safe to press either way.
  const unchecked = !!user && !session
  const asking = !!user && !!session && membership.isLoading
  const [gaveUp, setGaveUp] = useState(false)
  useEffect(() => {
    if (!asking) return
    const timer = setTimeout(() => setGaveUp(true), MEMBERSHIP_WAIT_MS)
    return () => clearTimeout(timer)
  }, [asking])

  /**
   * One server call uses the code for the signed-in person and puts them on the trip, all or nothing (acceptInvitation): a failure part-way cannot burn the
   * code, a code someone else used is refused, and tapping twice (or trying again after a dropped connection) gives the same answer. The server re-checks the
   * code itself, so there is no separate validate step.
   */
  const handleJoinAsAuthenticated = async () => {
    if (!user) return
    await guard.run(async () => {
      setJoining(true)
      setJoinError(null)
      try {
        const { tripId } = await acceptInvitation(code)
        navigate(tripId ? `/${tripId}` : '/', { replace: true })
      } catch (err) {
        setJoinError(err instanceof InvitationRefused ? err.message : "Couldn't join this trip. Try again.") // raw-error-ok: InvitationRefused carries our own sentence
      } finally {
        setJoining(false)
      }
    })
  }

  // `?auto=1` joins without another tap, ONLY for somebody who signed up with this very code on this device: an address anybody can send must not put a signed-in person
  // on a trip with one click (that would open their address and payment details to whoever made the trip).
  const autoJoin = searchParams.get('auto') === '1' && readPendingSignup()?.code?.trim().toUpperCase() === code.toUpperCase()
  const autoJoinStarted = useRef(false)
  useEffect(() => {
    if (!autoJoin || !user || !session || !preview || autoJoinStarted.current) return
    autoJoinStarted.current = true
    void handleJoinAsAuthenticated()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoJoin, user, session, preview])

  // A sign-up from this device whose answer was lost: the code now reads as used although the person may be on the trip. Asking again is safe
  // for the same person (acceptInvitation), so try once before saying the link is not valid.
  const recoverStarted = useRef(false)
  useEffect(() => {
    if (isLoading || preview || !user || !session || recoverStarted.current) return
    if (readPendingSignup()?.code?.trim().toUpperCase() !== code.toUpperCase()) return
    recoverStarted.current = true
    void acceptInvitation(code)
      .then(({ tripId }) => {
        clearPendingSignup()
        if (tripId) navigate(`/${tripId}`, { replace: true })
      })
      .catch(() => {
        /* truly not usable: the page already says so, with a way to the person's trips */
      })
  }, [isLoading, preview, user, session, code, navigate])

  if (isLoading) {
    return (
      <PublicShell>
        <Card className="space-y-4">
          <Skeleton variant="list" lines={2} />
          <Skeleton variant="card" height={48} />
        </Card>
      </PublicShell>
    )
  }

  if (!preview) {
    return (
      <PublicShell>
        <Card>
          <Card.Content className="space-y-3 text-center">
            <h1 className="text-heading text-[var(--text-primary)]">This invitation link isn't valid</h1>
            <p className="text-body text-[var(--text-secondary)]">The code may have expired or already been used. Ask your organiser for a fresh link.</p>
            {user ? (
              // A member who reopens a link that is now full, expired or switched off is still on the trip.
              <>
                <p className="text-body text-[var(--text-secondary)]">If you have already joined, the trip is in your list.</p>
                <Button variant="secondary" onClick={() => navigate('/')}>
                  Go to my trips
                </Button>
              </>
            ) : (
              <div className="flex flex-wrap items-center justify-center gap-3">
                <Link to="/login" className={OUTLINED_LINK}>
                  Sign in
                </Link>
                <Link to="/signup" className={PLAIN_LINK}>
                  I have another code
                </Link>
              </div>
            )}
          </Card.Content>
        </Card>
      </PublicShell>
    )
  }

  const onIt = !!user && !!membership.data
  const full = preview.is_full === true || preview.places_left === 0
  const placesLeft = !full && typeof preview.places_left === 'number' && preview.places_left > 0 ? preview.places_left : null
  const replyBy = !full && preview.reply_by && isYmd(preview.reply_by) ? preview.reply_by : null
  const message = invitationMessage(preview.organizer_message)
  const undecided = preview.dates_pending === true
  // The tile needs only these: the trip's colour and its first day, or that there is none yet.
  const mark = { id: preview.accent_seed, start_date: preview.start_date, chase_settings: { dates_pending: undecided } } as unknown as TripWithCount

  return (
    <PublicShell>
      <div>
        <p className="text-meta font-semibold text-[var(--text-muted)]">You're invited</p>
        <div className="mt-2 flex items-start gap-3">
          <TripMark trip={mark} />
          <div className="min-w-0 flex-1">
            <h1 className="break-words text-title text-[var(--text-primary)]">{preview.trip_name}</h1>
            <p className="break-words text-body text-[var(--text-secondary)]">{preview.location}</p>
            <p className="text-body text-[var(--text-secondary)]">{undecided ? DATES_UNDECIDED : formatDateRange(preview.start_date, preview.end_date)}</p>
            {undecided && !onIt && <p className="text-meta text-[var(--text-muted)]">You can help choose once you've joined.</p>}
          </div>
        </div>
      </div>

      {/* Not clipped: the foot below is pinned to the bottom of the window on a phone. */}
      <Card className="overflow-visible!">
        <Card.Content className="space-y-3">
          {preview.organizer_first_name && (
            <p className="break-words text-body text-[var(--text-secondary)]">
              <span className="font-medium text-[var(--text-primary)]">{preview.organizer_first_name}</span> is organising this trip.
            </p>
          )}
          <p className="text-body text-[var(--text-secondary)]">
            <span className="font-medium text-[var(--text-primary)]">
              {preview.confirmed_count} {preview.confirmed_count === 1 ? 'person' : 'people'}
            </span>{' '}
            in so far
          </p>
          {preview.estimated_cost != null && preview.estimated_cost > 0 && (
            <p className="text-body text-[var(--text-secondary)]">
              Planned so far: <span className="font-medium tabular-nums text-[var(--text-primary)]">≈{formatMoney(preview.estimated_cost, preview.cost_currency || 'GBP')}</span> a person
            </p>
          )}

          {full && <p className="text-body font-medium text-[var(--text-primary)]">The trip is full. If you join, you can go on the waitlist.</p>}
          {(placesLeft !== null || replyBy) && (
            <div className="text-body text-[var(--text-secondary)]">
              {placesLeft !== null && (
                <p>
                  {placesLeft} {placesLeft === 1 ? 'place' : 'places'} left
                </p>
              )}
              {replyBy && <p>Reply by {formatDay(replyBy)}</p>}
            </div>
          )}
          {message && <OrganiserMessage from={preview.organizer_first_name || 'the organiser'} message={message} />}

          {/* What joining means, before the button that does it. Who sees your details stands with the button, in the foot. */}
          {!onIt && (
            <ul className="space-y-1 border-t border-[var(--border-subtle)] pt-3 text-meta text-[var(--text-secondary)]">
              <li>Joining doesn't say you're coming. You answer that next.</li>
              <li>It's free, and it opens in your browser.</li>
            </ul>
          )}

          {joinError && (
            <Banner tone="danger" role="alert">
              {joinError}
            </Banner>
          )}

          {/* Always here, so that the sentence is read out when it arrives. */}
          <p role="status" className="text-body text-[var(--text-primary)] empty:hidden">
            {unchecked ? 'We couldn’t check your sign-in just now.' : ''}
          </p>

          {!unchecked && !user && (
            <p className="text-center text-meta text-[var(--text-muted)]">
              Already have an account?{' '}
              <Link to="/login" state={{ from: { pathname: `/join/${code.toUpperCase()}` } }} className={INLINE_LINK}>
                Sign in
              </Link>{' '}
              to join with your existing account.
            </p>
          )}

          <JoinFoot>
            {!onIt && (
              <p className="text-meta text-[var(--text-secondary)]">
                {CONTACTS_LOCKED
                  ? 'People on this trip can see your name and picture. Organisers can see your email address.'
                  : 'People on this trip can see your name, picture and email address.'}
              </p>
            )}
            {unchecked ? (
              <Button fullWidth onClick={() => navigate('/login', { state: { from: { pathname: `/join/${code.toUpperCase()}` } } })}>
                Sign in to join
              </Button>
            ) : asking && !gaveUp ? (
              // Not yet known whether they are on the trip: no button to press until it is.
              <Skeleton variant="card" height={48} />
            ) : user && membership.data ? (
              <>
                <p className="text-center text-body font-medium text-[var(--text-primary)]">You're already on this trip.</p>
                <Button fullWidth onClick={() => navigate(`/${tripId}`)}>
                  Open the trip
                </Button>
              </>
            ) : user ? (
              <Button fullWidth onClick={handleJoinAsAuthenticated} isLoading={joining}>
                Join this trip{profile?.first_name ? ` as ${profile.first_name}` : ''}
              </Button>
            ) : (
              <Button fullWidth onClick={() => navigate(`/signup?code=${encodeURIComponent(code.toUpperCase())}`)}>
                Join this trip
              </Button>
            )}
          </JoinFoot>
        </Card.Content>
      </Card>
    </PublicShell>
  )
}
