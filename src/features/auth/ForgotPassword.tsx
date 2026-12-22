import { useState, FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useAuth } from '../../hooks/useAuth'
import { Banner, Button, Input, Card } from '../../components/ui'
import { AuthLayout } from './AuthLayout'
import { INLINE_LINK } from './linkStyles'
import { validateEmail } from './lib/validation'
import { friendlyMessage } from '../../lib/errors/friendlyError'

export function ForgotPassword() {
  const navigate = useNavigate()
  const { resetPassword } = useAuth()
  const [email, setEmail] = useState('')
  const [emailError, setEmailError] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState(false)
  const [loading, setLoading] = useState(false)

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    setError(null)

    const emailErr = validateEmail(email)
    setEmailError(emailErr)
    if (emailErr) return

    setLoading(true)
    try {
      const { error } = await resetPassword(email)
      if (error) {
        setError(friendlyMessage(error))
      } else {
        setSuccess(true)
      }
    } catch {
      setError("Couldn't do that. Try again.")
    } finally {
      setLoading(false)
    }
  }

  if (success) {
    return (
      <AuthLayout title="Check your email">
        <Card>
          <Card.Content className="space-y-4">
            <p className="break-words text-body text-[var(--text-primary)]">
              We've sent a password reset link to <strong className="font-semibold">{email}</strong>.
            </p>
            <p className="text-body text-[var(--text-secondary)]">Click the link in the email to reset your password. It expires in 1 hour.</p>
            <Button variant="secondary" fullWidth onClick={() => navigate('/login')}>
              Back to sign in
            </Button>
          </Card.Content>
        </Card>
      </AuthLayout>
    )
  }

  return (
    <AuthLayout title="Forgot password?" subtitle="We'll email you a link to reset it">
      <Card>
        <Card.Content>
          <form onSubmit={handleSubmit} className="space-y-4" noValidate>
            {error && (
              <Banner tone="danger" role="alert">
                {error}
              </Banner>
            )}
            <Input
              id="forgot-email"
              label="Email"
              type="email"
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
            <Button type="submit" variant="primary" fullWidth isLoading={loading} missing={email.trim() ? null : { text: 'Enter your email.', field: 'forgot-email' }}>
              Send reset link
            </Button>
          </form>
        </Card.Content>
        <Card.Footer>
          <p className="w-full text-center text-body text-[var(--text-secondary)]">
            Remember your password?{' '}
            <Link to="/login" className={INLINE_LINK}>
              Sign in
            </Link>
          </p>
        </Card.Footer>
      </Card>
    </AuthLayout>
  )
}
