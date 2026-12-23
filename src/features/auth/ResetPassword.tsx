// one-primary: the expired-link screen and the form never show together
// Like sign-in and sign-up, the button stays filled while the boxes are empty (see Login.tsx and lib/filledValue).
import { useState, useEffect, FormEvent } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { supabase } from '../../lib/supabase'
import { Banner, Button, Input, Card, Skeleton } from '../../components/ui'
import { AuthLayout } from './AuthLayout'
import { validatePassword } from './lib/validation'
import { filledValue, focusFirstProblem } from './lib/filledValue'
import { resetHashKind, resetLinkView, type ResetHashKind } from './lib/resetLinkState'
import { friendlyMessage } from '../../lib/errors/friendlyError'

/**
 * "Set a new password". The form shows only for someone who really arrived from a reset email (see
 * lib/resetLinkState.ts for the rules); a plain signed-in session, an expired link or a used link gets
 * "This link has expired. Request a new one." instead. Everything is state, so the 3 second wait can never read
 * a stale value (the legacy page's bug).
 */
// The address fragment as it was when the app loaded: Supabase removes it from the address bar once it has
// used it, which can happen before this page mounts.
const HASH_AT_LOAD = typeof window !== 'undefined' ? window.location.hash : ''

export function ResetPassword() {
  const navigate = useNavigate()
  const routerHash = useLocation().hash
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [passwordError, setPasswordError] = useState<string | null>(null)
  const [confirmPasswordError, setConfirmPasswordError] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState(false)
  const [loading, setLoading] = useState(false)
  // What the link told us (the router's copy of the address survives Supabase tidying the address bar).
  const [hashKind] = useState<ResetHashKind>(() => {
    const fromRouter = resetHashKind(routerHash)
    return fromRouter !== 'none' ? fromRouter : resetHashKind(HASH_AT_LOAD)
  })
  const [recoveryEventSeen, setRecoveryEventSeen] = useState(false)
  const [signedOutSeen, setSignedOutSeen] = useState(false)
  const [sessionPresent, setSessionPresent] = useState(false)
  const [timedOut, setTimedOut] = useState(false)

  useEffect(() => {
    let isSubscribed = true

    supabase.auth.getSession().then(({ data: { session } }) => {
      if (isSubscribed && session) setSessionPresent(true)
    })

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (!isSubscribed) return
      if (session) setSessionPresent(true)
      if (event === 'PASSWORD_RECOVERY' && session) setRecoveryEventSeen(true)
      else if (event === 'SIGNED_OUT') setSignedOutSeen(true)
    })

    // Give Supabase a moment to announce the recovery; then the link is treated as expired.
    const timeout = setTimeout(() => {
      if (isSubscribed) setTimedOut(true)
    }, 3000)

    return () => {
      isSubscribed = false
      clearTimeout(timeout)
      subscription.unsubscribe()
    }
  }, [])

  const view = resetLinkView({ hashKind, recoveryEventSeen, signedOutSeen, sessionPresent, timedOut })

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    const filled = filledValue(e.target, 'new-password')
    const filledAgain = filledValue(e.target, 'confirm-password')
    setPassword(filled)
    setConfirmPassword(filledAgain)
    setError(null)

    const passwordErr = validatePassword(filled, 'New password')
    const confirmErr = !filledAgain
      ? 'Please confirm your password'
      : filledAgain !== filled
        ? 'Passwords do not match'
        : null
    setPasswordError(passwordErr)
    setConfirmPasswordError(confirmErr)
    if (passwordErr || confirmErr) {
      focusFirstProblem(e.target, [['new-password', passwordErr], ['confirm-password', confirmErr]])
      return
    }

    setLoading(true)
    try {
      const { error } = await supabase.auth.updateUser({ password: filled })
      if (error) {
        setError(friendlyMessage(error))
      } else {
        setSuccess(true)
        setTimeout(() => navigate('/'), 2000)
      }
    } catch {
      setError("Couldn't do that. Try again.")
    } finally {
      setLoading(false)
    }
  }

  if (view === 'expired') {
    return (
      <AuthLayout title="This link has expired">
        <Card>
          <Card.Content className="space-y-4">
            <p className="text-body text-[var(--text-secondary)]">This link has expired. Request a new one.</p>
            <Button fullWidth onClick={() => navigate('/forgot-password')}>
              Request a new link
            </Button>
          </Card.Content>
        </Card>
      </AuthLayout>
    )
  }

  if (view === 'checking') {
    return (
      <AuthLayout title="Checking your link">
        <Card>
          <Card.Content className="space-y-4">
            <p className="text-body text-[var(--text-secondary)]">Please wait while we verify your reset link.</p>
            <Skeleton variant="list" lines={2} />
          </Card.Content>
        </Card>
      </AuthLayout>
    )
  }

  if (success) {
    return (
      <AuthLayout title="Password updated">
        <Card>
          <Card.Content>
            <p role="status" className="text-body text-[var(--text-secondary)]">
              Taking you to your trips…
            </p>
          </Card.Content>
        </Card>
      </AuthLayout>
    )
  }

  return (
    <AuthLayout title="Set a new password">
      <Card>
        <Card.Content>
          <form onSubmit={handleSubmit} className="space-y-4" noValidate>
            {error && (
              <Banner tone="danger" role="alert">
                {error}
              </Banner>
            )}
            <Input
              label="New password"
              name="new-password"
              autoComplete="new-password"
              type="password"
              value={password}
              onChange={(e) => {
                setPassword(e.target.value)
                setPasswordError(null)
                // Re-validate confirm too, since it's checked against this value.
                if (confirmPasswordError) setConfirmPasswordError(null)
              }}
              placeholder="••••••••"
              required
              disabled={loading}
              helperText={passwordError ? undefined : 'Minimum 6 characters'}
              error={passwordError ?? undefined}
              autoFocus
            />
            <Input
              label="Confirm password"
              name="confirm-password"
              autoComplete="new-password"
              type="password"
              value={confirmPassword}
              onChange={(e) => {
                setConfirmPassword(e.target.value)
                setConfirmPasswordError(null)
              }}
              placeholder="••••••••"
              required
              disabled={loading}
              error={confirmPasswordError ?? undefined}
            />
            <Button type="submit" variant="primary" fullWidth isLoading={loading}>
              Update password
            </Button>
          </form>
        </Card.Content>
      </Card>
    </AuthLayout>
  )
}
