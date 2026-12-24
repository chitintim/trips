import { Suspense, useEffect, useState } from 'react'
import { useNavigate, useLocation } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { reportError } from '../lib/reportError'
import { readPendingSignup, reconcilePendingSignup } from '../features/auth/lib/finalizeSignup'
import { lazyWithRetry } from '../lib/lazyWithRetry'
import { isExpiredLinkHash } from '../features/auth/lib/postLoginRedirect'
import { Button, Icon, Skeleton } from './ui'

// Only somebody arriving by an emailed link needs these: they are not part of opening a trip.
const HadAccount = lazyWithRetry(() => import('../features/auth/HadAccount').then((m) => ({ default: m.HadAccount })))

type Status = 'idle' | 'processing' | 'error' | 'had-account'

/**
 * Component that detects auth callbacks from email links and redirects appropriately
 * Supabase sends users back to the site URL with hash parameters like:
 * #access_token=...&type=recovery (for password reset)
 * #access_token=...&type=signup (for email confirmation)
 *
 * Mounted once at the app root (sibling of <Routes>, not a route of its
 * own — see App.tsx), so it renders on every page. It must stay invisible
 * (return null) for the overwhelmingly common case of a normal navigation
 * with no auth hash; the spinner/error states below only ever show while
 * there's a hash to process.
 */
export function AuthCallback() {
  const navigate = useNavigate()
  const location = useLocation()
  const [status, setStatus] = useState<Status>('idle')
  // Where "Open the trip" goes, for somebody who turned out to have an account already.
  const [hadAccountTrip, setHadAccountTrip] = useState<string | null>(null)

  useEffect(() => {
    if (!location.hash) {
      setStatus('idle')
      return
    }

    const hashParams = new URLSearchParams(location.hash.substring(1))
    const type = hashParams.get('type')
    const accessToken = hashParams.get('access_token')

    if (type === 'recovery') {
      // Password recovery - redirect to reset password page (only if not already there)
      if (location.pathname !== '/reset-password') {
        setStatus('processing')
        // Preserve the hash when redirecting
        navigate('/reset-password' + location.hash, { replace: true })
      } else {
        // Already there (this is the re-render after the navigate above) --
        // hand off to ResetPassword's own session-detection UI instead of
        // sitting in 'processing' forever, which would otherwise permanently
        // overlay that page with this component's spinner.
        setStatus('idle')
      }
      return
    }

    // 'magiclink': somebody who already had an account and signed up from a trip's link clicked the emailed link instead of typing its code.
    if ((type === 'signup' || (type === 'magiclink' && readPendingSignup())) && accessToken) {
      setStatus('processing')
      // Email confirmation. A user who clicked the emailed magic link
      // (instead of typing the 6-digit code into Signup's verify step)
      // lands here signed in but WITHOUT Signup.tsx's finalizeAccount
      // having run -- profile fields and invitation consumption would be
      // silently dropped. Reconcile from the pending payload Signup stored
      // in localStorage when it requested the OTP (no-op when absent or
      // already finalized) before heading to the dashboard. Reconciliation
      // failures are reported but never trap the user on this spinner --
      // the trigger-populated metadata profile still exists either way.
      let cancelled = false
      // detectSessionInUrl may still be exchanging the hash for a session
      // when this effect runs, so fall back to waiting (bounded) for the
      // SIGNED_IN event before giving up on reconciliation.
      const waitForUser = async (): Promise<{ id: string; email?: string; email_confirmed_at?: string; last_sign_in_at?: string; app_metadata?: Record<string, unknown> } | null> => {
        const { data: { session } } = await supabase.auth.getSession()
        if (session?.user) return session.user
        return new Promise((resolve) => {
          // Timer created first (it can never fire before the next macrotask,
          // so `subscription` below is always initialized when it runs).
          const timer = setTimeout(() => {
            subscription.unsubscribe()
            resolve(null)
          }, 5000)
          const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, s) => {
            if (s?.user) {
              clearTimeout(timer)
              subscription.unsubscribe()
              resolve(s.user)
            }
          })
        })
      }
      void (async () => {
        let next = '/'
        try {
          const signedIn = await waitForUser()
          // Read before reconciling: a successful finish clears it.
          const pendingTrip = readPendingSignup()?.tripId
          // Already theirs before this sign-up began (lib/signupFlow), or made by it: the same answer the code screen gives.
          const [{ hadAccount }, { clearSignupFlow, readSignupFlow }] = await Promise.all([import('../features/auth/lib/verifySignup'), import('../features/auth/lib/signupFlow')])
          const existing = !!signedIn && hadAccount(signedIn, signedIn.email ? readSignupFlow(signedIn.email) : null)
          const finished = !!signedIn && (await reconcilePendingSignup(signedIn.id, signedIn.email, undefined, undefined, existing))
          if (finished) clearSignupFlow()
          if (finished && existing) {
            // Told what was and was not changed before going on (review 143 item 17). Even if the client has meanwhile taken the tokens out
            // of the address (which runs this effect again): this component stays mounted, and the news is still owed.
            setHadAccountTrip(pendingTrip ?? null)
            setStatus('had-account')
            return
          }
          if (finished) {
            // Straight into the trip they were invited to, as the in-page sign-up does.
            if (pendingTrip) next = `/${pendingTrip}`
          } else if (signedIn) {
            // Still stored means it failed for a passing reason (their own sign-up, nothing used up): the trip's invitation
            // page offers the join again, rather than leaving them on an empty dashboard with no word about it.
            const left = readPendingSignup()
            const theirs = !!left?.email && left.email.toLowerCase() === signedIn.email?.toLowerCase()
            if (theirs && left?.tripId && left.code) next = `/join/${encodeURIComponent(left.code.toUpperCase())}`
          }
        } catch (err) {
          reportError(err, 'auth-callback:reconcile-pending-signup')
        }
        if (!cancelled) navigate(next, { replace: true })
      })()
      return () => {
        cancelled = true
      }
    }

    // Hash present but not a recovery/signup callback. Only treat it as a
    // (broken) auth callback if it actually looks like one -- other parts of
    // the app may legitimately use hash fragments for their own purposes
    // (e.g. deep-linking to `#day-3` within a trip, see
    // postLoginRedirect.test.ts), and those must keep rendering normally
    // rather than being swallowed by this component.
    const looksLikeAuthHash =
      hashParams.has('access_token') || hashParams.has('error') || hashParams.has('error_description') || !!type
    if (!looksLikeAuthHash) {
      setStatus('idle')
      return
    }

    // The reset page says for itself that its link has run out.
    if (hashParams.has('error') && location.pathname === '/reset-password') {
      setStatus('idle')
      return
    }

    // An emailed link that has run out: on to sign-in, which says so and offers a new code. Somebody already signed in stays
    // where they are. No cancelling: the sign-in check below may be overtaken by the move to sign-in, and this still has to land.
    if (isExpiredLinkHash(location.hash)) {
      setStatus('idle')
      void supabase.auth.getSession().then(({ data: { session } }) => {
        if (session) navigate(location.pathname, { replace: true })
        else navigate('/login', { replace: true, state: { linkExpired: true } })
      })
      return
    }

    // Supabase's client (detectSessionInUrl) may still be establishing a
    // session from this hash asynchronously, so check before declaring the
    // link broken.
    let cancelled = false
    setStatus('processing')
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (cancelled) return
      setStatus(session ? 'idle' : 'error')
    })
    return () => {
      cancelled = true
    }
  }, [location.hash, location.pathname, navigate])

  if (status === 'idle') return null

  if (status === 'had-account') {
    return (
      <div className="fixed inset-0 z-modal overflow-y-auto bg-[var(--surface-page)]">
        <Suspense fallback={<Skeleton variant="list" lines={3} />}>
          <HadAccount tripId={hadAccountTrip} onOpen={() => navigate(hadAccountTrip ? `/${hadAccountTrip}` : '/', { replace: true })} />
        </Suspense>
      </div>
    )
  }

  if (status === 'error') {
    return (
      <div className="fixed inset-0 z-modal flex items-center justify-center bg-[var(--surface-page)] p-4">
        <div className="max-w-xs space-y-3 text-center">
          <Icon name="warning" className="mx-auto text-[var(--text-muted)]" />
          <h1 className="text-heading text-[var(--text-primary)]">This link isn't working</h1>
          <p className="text-body text-[var(--text-secondary)]">It may have expired or already been used. Try signing in again.</p>
          <Button variant="primary" onClick={() => navigate('/login', { replace: true })}>
            Go to sign in
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div className="fixed inset-0 z-modal flex items-center justify-center bg-[var(--surface-page)] p-4">
      <div className="w-full max-w-xs space-y-4">
        <p role="status" className="text-center text-body text-[var(--text-secondary)]">
          Signing you in…
        </p>
        <Skeleton variant="list" lines={2} />
      </div>
    </div>
  )
}
