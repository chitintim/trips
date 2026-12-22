import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { callRpc } from '../../lib/callRpc'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../hooks/useAuth'
import { useCurrentUserRow } from '../../lib/queries'
import { Button, Card, Skeleton } from '../../components/ui'
import { JoinCover } from '../../components/ui/illustrations'
import { getTripAccentStyle } from '../../components/layout/tripAccent'
import { formatMoney } from '../../lib/money'
import { formatDateRange } from '../../lib/time'
import { useSubmitGuard } from '../../lib/submitGuard'
import { acceptInvitation, InvitationRefused } from './lib/acceptInvitation'
import { clearPendingSignup, readPendingSignup } from './lib/finalizeSignup'
import { useRefreshIfStale } from './lib/useRefreshIfStale'

interface InvitationPreview {
  trip_name: string
  location: string
  start_date: string
  end_date: string
  accent_seed: string
  estimated_cost: number | null
  cost_currency: string | null
  confirmed_count: number
  organizer_first_name: string | null
}

/**
 * `get_invitation_preview` is a post-codegen RPC (see
 * supabase/migrations/20260707130000_invitation_preview.sql) — the generated
 * Database types don't know it yet, hence the narrow local typing here.
 * Returns zero rows for invalid/used/expired codes. Routed through callRpc
 * (src/lib/callRpc.ts), which guarantees this never throws (a thrown
 * client-side exception used to be swallowed by useQuery into an
 * indistinguishable "invalid" dead end with zero trace, which is exactly
 * what made the 2026-07-10 incident hard to diagnose — callRpc now reports
 * every failure via reportError instead) and always calls
 * `supabase.rpc(...)` as a direct method call, so the detached-`this`
 * footgun that bit this exact call site on 2026-07-10 is structurally
 * avoided rather than relying on a comment.
 */
async function fetchInvitationPreview(code: string): Promise<InvitationPreview | null> {
  const { data, error } = await callRpc<InvitationPreview[]>('get_invitation_preview', { p_code: code })
  if (error) return null // treat any failure as "not a valid invitation"
  const rows = Array.isArray(data) ? data : []
  return rows[0] ?? null
}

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
 * signup — cover with the trip's accent, dates, cost band, who's-in count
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
  const { user } = useAuth()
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
    enabled: !!tripId && !!user,
    retry: false,
  })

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
        setJoinError(err instanceof InvitationRefused ? err.message : "Couldn't join this trip. Try again.")
      } finally {
        setJoining(false)
      }
    })
  }

  // `?auto=1` (the sign-up page sends a brand-new person back here once they are signed in): join without another tap.
  const autoJoin = searchParams.get('auto') === '1'
  const autoJoinStarted = useRef(false)
  useEffect(() => {
    if (!autoJoin || !user || !preview || autoJoinStarted.current) return
    autoJoinStarted.current = true
    void handleJoinAsAuthenticated()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoJoin, user, preview])

  // A sign-up from this device whose answer was lost: the code now reads as used although the person may be on the trip. Asking again is safe
  // for the same person (acceptInvitation), so try once before saying the link is not valid.
  const recoverStarted = useRef(false)
  useEffect(() => {
    if (isLoading || preview || !user || recoverStarted.current) return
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
  }, [isLoading, preview, user, code, navigate])

  if (isLoading) {
    return (
      <div className="min-h-screen bg-[var(--surface-page)] flex items-center justify-center p-4">
        <div className="max-w-md w-full space-y-4">
          <Skeleton variant="card" height={168} />
          <Card>
            <Card.Content className="space-y-3">
              <Skeleton variant="text" lines={2} />
              <Skeleton variant="card" height={44} />
            </Card.Content>
          </Card>
        </div>
      </div>
    )
  }

  if (!preview) {
    return (
      <div className="min-h-screen bg-[var(--surface-page)] flex items-center justify-center p-4">
        <Card className="max-w-md w-full">
          <Card.Content className="py-10 text-center space-y-3">
            <JoinCover className="w-32 h-24 mx-auto text-[var(--text-muted)]" />
            <h1 className="text-lg font-semibold text-[var(--text-primary)]">This invitation link isn't valid</h1>
            <p className="text-sm text-[var(--text-secondary)]">
              The code may have expired or already been used. Ask your organiser for a fresh link.
            </p>
            {user ? (
              // A member who reopens a link that is now full, expired or switched off is still on the trip.
              <>
                <p className="text-sm text-[var(--text-secondary)]">If you have already joined, the trip is in your list.</p>
                <div className="flex justify-center pt-2">
                  <Link to="/">
                    <Button variant="secondary">Go to my trips</Button>
                  </Link>
                </div>
              </>
            ) : (
              <div className="flex justify-center gap-3 pt-2">
                <Link to="/login">
                  <Button variant="secondary">Sign in</Button>
                </Link>
                <Link to="/signup">
                  <Button variant="ghost">I have another code</Button>
                </Link>
              </div>
            )}
          </Card.Content>
        </Card>
      </div>
    )
  }

  return (
    <div
      data-trip-accent
      style={getTripAccentStyle(preview.accent_seed)}
      className="min-h-screen bg-[var(--surface-page)] flex items-center justify-center p-4"
    >
      <div className="max-w-md w-full space-y-4">
        {/* Cover */}
        <div className="bg-accent-600 text-white px-6 pt-10 pb-8 rounded-[var(--radius-xl)] text-center">
          <p className="text-white/80 text-sm font-medium uppercase tracking-wide">You're invited</p>
          <h1 className="text-3xl font-semibold mt-2">{preview.trip_name}</h1>
          <p className="text-white/90 mt-1">{preview.location}</p>
          <p className="text-white/80 text-sm mt-3">{formatDateRange(preview.start_date, preview.end_date)}</p>
        </div>

        <Card>
          <Card.Content className="space-y-3">
            {preview.organizer_first_name && (
              <p className="text-sm text-[var(--text-secondary)]">
                <span className="font-medium text-[var(--text-primary)]">{preview.organizer_first_name}</span> is
                organizing this trip.
              </p>
            )}
            <div className="flex items-center gap-4 text-sm text-[var(--text-secondary)]">
              <span>
                👥{' '}
                <span className="font-medium text-[var(--text-primary)]">
                  {preview.confirmed_count} {preview.confirmed_count === 1 ? 'person' : 'people'}
                </span>{' '}
                in so far
              </span>
              {preview.estimated_cost != null && preview.estimated_cost > 0 && (
                <span>
                  💷 ~
                  <span className="font-medium text-[var(--text-primary)]">
                    {formatMoney(preview.estimated_cost, preview.cost_currency || 'GBP')}
                  </span>
                  /person
                </span>
              )}
            </div>

            {joinError && (
              <div role="alert" className="bg-[var(--surface-danger-soft)] border border-[var(--border-danger-soft)] text-[var(--text-danger-on-soft)] rounded-[var(--radius-md)] p-3 text-sm">
                {joinError}
              </div>
            )}

            {user && membership.isLoading ? (
              // Not yet known whether they are on the trip: no button to press until it is.
              <Skeleton variant="card" height={44} />
            ) : user && membership.data ? (
              <>
                <p className="text-center text-sm font-medium text-[var(--text-primary)]">You're already on this trip.</p>
                <Button fullWidth onClick={() => navigate(`/${tripId}`)}>
                  Open the trip
                </Button>
              </>
            ) : user ? (
              <Button fullWidth onClick={handleJoinAsAuthenticated} isLoading={joining}>
                Join this trip{profile?.first_name ? ` as ${profile.first_name}` : ''}
              </Button>
            ) : (
              <>
                <Button fullWidth onClick={() => navigate(`/signup?code=${encodeURIComponent(code.toUpperCase())}`)}>
                  Join this trip
                </Button>
                <p className="text-center text-xs text-[var(--text-muted)]">
                  Already have an account?{' '}
                  <Link
                    to="/login"
                    state={{ from: { pathname: `/join/${code.toUpperCase()}` } }}
                    className="text-[var(--text-accent)] hover:underline"
                  >
                    Sign in
                  </Link>{' '}
                  to join with your existing account.
                </p>
              </>
            )}
          </Card.Content>
        </Card>
      </div>
    </div>
  )
}
