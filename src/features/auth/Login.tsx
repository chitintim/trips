// one-primary: one form is shown at a time
//
// The documented exception to "a main button is tonal while something is missing": sign-in, sign-up and reset keep a filled
// button while empty, because a password manager can fill the boxes without the page hearing of it. A submit reads the boxes
// (lib/filledValue), says what is missing under the first such box and moves there.
import { useState, useEffect, FormEvent } from 'react'
import { useNavigate, useLocation, Link } from 'react-router-dom'
import { useAuth } from '../../hooks/useAuth'
import { Banner, Button, Input, Card, SegmentedControl } from '../../components/ui'
import { AuthLayout } from './AuthLayout'
import { INLINE_LINK, PLAIN_LINK } from './linkStyles'
import { cameByExpiredLink, resolvePostLoginDestination, signupPathFor } from './lib/postLoginRedirect'
import { validateEmail, validateRequired } from './lib/validation'
import { filledValue, focusFirstProblem } from './lib/filledValue'
import { friendlyMessage } from '../../lib/errors/friendlyError'
import { forgetJustSignedOut, readJustSignedOut } from './lib/justSignedOut'

// An account created by sign-up whose emailed code was never entered. Open sign-up is off, so Supabase refuses to send that
// address a sign-in code; a password reset email is still sent, and following it confirms the address.
const NOT_CONFIRMED_MESSAGE =
  "This email address hasn't been confirmed yet. Use \"Forgot password?\" on the Password tab: the email we send confirms your address and lets you set a password."
const NO_ACCOUNT_MESSAGE = "We couldn't find an account for that email address. Check the spelling, or sign up with your invitation code."

function signInErrorMessage(error: { message: string; code?: string }): string {
  if (error.code === 'email_not_confirmed' || /email not confirmed/i.test(error.message)) return NOT_CONFIRMED_MESSAGE
  // "Signups not allowed for otp": no account. "... for this instance": there is one, but it was never confirmed.
  if (/signups not allowed for otp/i.test(error.message)) return NO_ACCOUNT_MESSAGE
  if (error.code === 'signup_disabled' || /signups not allowed for this instance/i.test(error.message)) return NOT_CONFIRMED_MESSAGE
  return friendlyMessage(error)
}

/** An invitation to a trip, or a trip's own address. */
const INVITE_ADDRESS = /^\/join\/[^/]+\/?$/i
const TRIP_ADDRESS = /^\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(\/[^/]*)?\/?$/i

/**
 * Was the person stopped on their way to a trip? Signing out from a trip also arrives here with the trip as the place they
 * came from, but then the page itself was loaded at sign-in.
 */
function onTheWayToATrip(path: string): boolean {
  if (INVITE_ADDRESS.test(path)) return true
  const loaded = performance.getEntriesByType?.('navigation')[0]?.name
  return TRIP_ADDRESS.test(path) && !(loaded && new URL(loaded).pathname.endsWith('/login'))
}

type Mode = 'password' | 'otp'
type OtpStep = 'request' | 'verify'

export function Login() {
  const navigate = useNavigate()
  const location = useLocation()
  const { signIn, requestEmailOtp, verifyEmailOtp } = useAuth()

  // An emailed link that had run out brought the person here (AuthCallback): the way back in is a new code.
  const linkExpired = cameByExpiredLink(location.state)
  const forTrip = onTheWayToATrip((location.state as { from?: { pathname?: string } } | null)?.from?.pathname ?? '')

  // Somebody who has just signed out is not being welcomed back: the page is simply where you sign in.
  const [signedOut] = useState(readJustSignedOut)

  const [mode, setMode] = useState<Mode>(linkExpired ? 'otp' : 'password')
  useEffect(() => {
    if (linkExpired) setMode('otp')
  }, [linkExpired])

  // Password tab
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [emailError, setEmailError] = useState<string | null>(null)
  const [passwordError, setPasswordError] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  // OTP tab
  const [otpStep, setOtpStep] = useState<OtpStep>('request')
  const [otpEmail, setOtpEmail] = useState('')
  const [otpCode, setOtpCode] = useState('')
  const [otpEmailError, setOtpEmailError] = useState<string | null>(null)
  const [otpError, setOtpError] = useState<string | null>(null)
  const [otpLoading, setOtpLoading] = useState(false)

  // Shared by BOTH auth paths (password submit + OTP verify): return to the
  // exact pre-auth URL — path, query AND hash (claim/join deep links).
  const goToIntendedDestination = () => {
    forgetJustSignedOut()
    navigate(resolvePostLoginDestination(location.state), { replace: true })
  }

  const handlePasswordSubmit = async (e: FormEvent) => {
    e.preventDefault()
    const filledEmail = filledValue(e.target, 'username')
    const filledPassword = filledValue(e.target, 'current-password')
    setEmail(filledEmail)
    setPassword(filledPassword)
    setError(null)

    const emailErr = validateEmail(filledEmail)
    const passwordErr = validateRequired(filledPassword, 'Password')
    setEmailError(emailErr)
    setPasswordError(passwordErr)
    if (emailErr || passwordErr) {
      focusFirstProblem(e.target, [['username', emailErr], ['current-password', passwordErr]])
      return
    }

    setLoading(true)
    try {
      // iOS keyboards often add a trailing space to an email: trim it before it reaches the sign-in call
      const { error } = await signIn({ email: filledEmail.trim(), password: filledPassword })
      if (error) {
        setError(signInErrorMessage(error))
      } else {
        goToIntendedDestination()
      }
    } catch {
      setError("Couldn't do that. Try again.")
    } finally {
      setLoading(false)
    }
  }

  const handleRequestOtp = async (e: FormEvent) => {
    e.preventDefault()
    const filledEmail = filledValue(e.target, 'username')
    setOtpEmail(filledEmail)
    setOtpError(null)

    const emailErr = validateEmail(filledEmail)
    setOtpEmailError(emailErr)
    if (emailErr) {
      focusFirstProblem(e.target, [['username', emailErr]])
      return
    }

    setOtpLoading(true)
    try {
      const { error } = await requestEmailOtp(filledEmail.trim())
      if (error) {
        setOtpError(signInErrorMessage(error))
      } else {
        setOtpStep('verify')
      }
    } catch {
      setOtpError("Couldn't do that. Try again.")
    } finally {
      setOtpLoading(false)
    }
  }

  const handleVerifyOtp = async (e: FormEvent) => {
    e.preventDefault()
    setOtpError(null)
    setOtpLoading(true)
    try {
      const { error } = await verifyEmailOtp(otpEmail.trim(), otpCode.trim())
      if (error) {
        setOtpError(signInErrorMessage(error))
      } else {
        goToIntendedDestination()
      }
    } catch {
      setOtpError("Couldn't do that. Try again.")
    } finally {
      setOtpLoading(false)
    }
  }

  return (
    <AuthLayout title={signedOut ? 'Sign in' : forTrip ? 'Sign in to see the trip' : 'Welcome back'} subtitle={signedOut || forTrip ? undefined : 'Sign in to continue planning'}>
      {linkExpired && (
        <Banner tone="warn" role="status">
          That link has expired. Ask for a new code below.
        </Banner>
      )}
      <Card>
        <Card.Content className="space-y-4">
          <SegmentedControl
            fullWidth
            // at twice the text size the two words do not fit side by side on a small phone: the second goes underneath
            className="flex-wrap [&>button]:flex-auto"
            value={mode}
            onChange={(v) => {
              setMode(v)
              setError(null)
              setOtpError(null)
              setEmailError(null)
              setPasswordError(null)
              setOtpEmailError(null)
            }}
            options={[
              { value: 'password', label: 'Password' },
              { value: 'otp', label: 'Email me a code' },
            ]}
          />

          {mode === 'password' && (
            <form onSubmit={handlePasswordSubmit} className="space-y-4" noValidate>
              {error && (
                <Banner tone="danger" role="alert">
                  {error}
                </Banner>
              )}
              <Input
                id="login-email"
                name="username"
                label="Email"
                type="email"
                inputMode="email"
                // "username", not "email": this is the sign-in identifier
                // paired with the password field below, and that's the
                // token password managers key credential save/fill off —
                // matches how the field is used even though it happens to
                // be email-shaped.
                autoComplete="username"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value)
                  setEmailError(null)
                }}
                placeholder="you@example.com"
                required
                disabled={loading}
                autoFocus
                error={emailError ?? undefined}
              />
              <Input
                id="login-password"
                name="current-password"
                label="Password"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value)
                  setPasswordError(null)
                }}
                placeholder="••••••••"
                required
                disabled={loading}
                error={passwordError ?? undefined}
              />
              <div className="text-right">
                <Link to="/forgot-password" className={PLAIN_LINK}>
                  Forgot password?
                </Link>
              </div>
              <Button type="submit" variant="primary" fullWidth isLoading={loading}>
                Sign in
              </Button>
            </form>
          )}

          {mode === 'otp' && otpStep === 'request' && (
            <form onSubmit={handleRequestOtp} className="space-y-4" noValidate>
              {otpError && (
                <Banner tone="danger" role="alert">
                  {otpError}
                </Banner>
              )}
              <p className="text-body text-[var(--text-secondary)]">
                We'll email you a 6-digit code — no password needed.
              </p>
              <Input
                id="login-otp-email"
                name="username"
                label="Email"
                type="email"
                inputMode="email"
                autoComplete="username"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                value={otpEmail}
                onChange={(e) => {
                  setOtpEmail(e.target.value)
                  setOtpEmailError(null)
                }}
                placeholder="you@example.com"
                required
                disabled={otpLoading}
                error={otpEmailError ?? undefined}
              />
              <Button type="submit" variant="primary" fullWidth isLoading={otpLoading}>
                Send code
              </Button>
            </form>
          )}

          {mode === 'otp' && otpStep === 'verify' && (
            <form onSubmit={handleVerifyOtp} className="space-y-4" noValidate>
              {otpError && (
                <Banner tone="danger" role="alert">
                  {otpError}
                </Banner>
              )}
              <p className="break-words text-body text-[var(--text-secondary)]">
                Enter the code sent to <strong>{otpEmail}</strong>
              </p>
              <Input
                id="login-code"
                label="6-digit code"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={otpCode}
                onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, ''))}
                placeholder="123456"
                required
                disabled={otpLoading}
                autoFocus
              />
              <Button
                type="submit"
                variant="primary"
                fullWidth
                isLoading={otpLoading}
                missing={otpCode.length !== 6 ? { text: 'Enter the 6-digit code.', field: 'login-code' } : null}
              >
                Verify & sign in
              </Button>
              <Button
                variant="quiet"
                fullWidth
                onClick={() => {
                  setOtpStep('request')
                  setOtpCode('')
                  setOtpError(null)
                }}
                disabled={otpLoading}
              >
                Use a different email
              </Button>
            </form>
          )}
        </Card.Content>

        <Card.Footer>
          <p className="w-full text-center text-body text-[var(--text-secondary)]">
            Don't have an account?{' '}
            {/* Someone sent here from an invitation who turns out to have no account keeps the code. */}
            <Link to={signupPathFor(location.state)} className={INLINE_LINK}>
              Sign up with invitation code
            </Link>
          </p>
        </Card.Footer>
      </Card>

      <p className="text-center text-body text-[var(--text-muted)]">
        Got a link to a trip? Sign in with the address your organiser invited. If you have no account, ask them for an invite link.
      </p>
    </AuthLayout>
  )
}
