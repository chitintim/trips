// one-primary: one step is shown at a time
// Like sign-in, the invitation and details steps keep a filled button while empty (see Login.tsx and lib/filledValue).
import { useState, FormEvent, useEffect, useMemo } from 'react'
import { useNavigate, Link, useSearchParams } from 'react-router-dom'
import { useAuth } from '../../hooks/useAuth'
import { supabase } from '../../lib/supabase'
import { useFormDraft } from '../../lib/forms/useFormDraft'
import { useUnsavedChangesGuard } from '../../lib/forms/useUnsavedChangesGuard'
import { Avatar, Banner, Button, Card, Disclosure, Icon, Input, SegmentedControl, Stepper } from '../../components/ui'
import { AvatarBuilder } from '../../components/AvatarBuilder'
import { AvatarIconPicker } from '../../components/AvatarIconPicker'
import { AvatarPhotoPicker } from '../../components/AvatarPhotoPicker'
import { Welcome } from '../../components/Welcome'
import { processAndUploadAvatar } from '../../lib/avatarUpload'
import { type AvatarIconName } from '../../components/ui/Avatar'
import { AvatarData, AnyAvatarData } from '../../types'
import { AuthLayout } from './AuthLayout'
import { INLINE_LINK } from './linkStyles'
import { validateEmail, validateEmailConfirmation, validatePassword, validateRequired } from './lib/validation'
import { finalizeSignup, storePendingSignup, clearPendingSignup } from './lib/finalizeSignup'
import {
  checkInvitation,
  requestInviteSignup,
  resendErrorMessage,
  signupErrorMessage,
  RESEND_COOLDOWN_SECONDS,
} from './lib/inviteSignup'
import { completeSignupVerification } from './lib/verifySignup'
import { filledValue, focusFirstProblem } from './lib/filledValue'
import { reportError } from '../../lib/reportError'

type Step = 'invitation' | 'details' | 'otp-verify' | 'welcome'
type AccountMode = 'otp' | 'password'
type AvatarTab = 'photo' | 'icons' | 'emoji'

// Matches ProfileModal's DEFAULT_ICON (same default icon/color for both
// pickers, since they're the same design).
// design-ok: the default avatar a person can change (stored data, not a screen colour)
const DEFAULT_ICON: { icon: AvatarIconName; bgColor: string } = { icon: 'mountain', bgColor: '#0ea5e9' }
// design-ok: the same default in the older emoji shape
const DEFAULT_EMOJI_AVATAR: AvatarData = { emoji: '😊', accessory: null, bgColor: '#0ea5e9' }

/** Fields draft-persisted across the details step (Form & Flow Standard §5.2)
 * -- an app-switch mid-signup (e.g. tabbing away to fetch an OTP from email)
 * must not lose what the user already typed. Deliberately excludes:
 *  - `password`: sessionStorage is readable by any script/extension on the
 *    page, and unlike name/avatar it's a single quick field to retype, so
 *    the security cost of persisting it isn't worth the convenience.
 *  - the pending photo File: not JSON-serializable (see below, kept in
 *    plain state and accepted lost on reload).
 */
interface SignupDraftValues {
  email: string
  confirmEmail: string
  firstName: string
  lastName: string
  avatarTab: AvatarTab
  iconChoice: { icon: AvatarIconName; bgColor: string }
  avatarData: AvatarData
}

const EMPTY_DRAFT: SignupDraftValues = {
  email: '',
  confirmEmail: '',
  firstName: '',
  lastName: '',
  avatarTab: 'icons',
  iconChoice: DEFAULT_ICON,
  avatarData: DEFAULT_EMOJI_AVATAR,
}

/**
 * Invitation-only signup, OTP-first: after the invitation code validates,
 * the user picks between "email me a code" (no password ever needed,
 * settable later in profile) or setting a password up front. Both paths
 * converge on the same profile completion (name + avatar system v2 picker
 * -- Photo/Icons/Emoji(legacy), same as ProfileModal, UX_REDESIGN.md
 * "Avatar system v2") before finalizing the account and consuming the
 * invitation.
 */
export function Signup() {
  const navigate = useNavigate()
  const { user, loading: authLoading, verifyEmailOtp } = useAuth()
  const [searchParams] = useSearchParams()

  const [step, setStep] = useState<Step>('invitation')

  // Invitation validation. Lazy-initialized from the URL (not a useEffect)
  // so a `?code=` deep link is available synchronously on first render --
  // needed so the draft below can be keyed correctly from the very first
  // mount instead of a tick later.
  const [invitationCode, setInvitationCode] = useState(() => searchParams.get('code')?.toUpperCase() ?? '')
  useEffect(() => {
    const codeFromUrl = searchParams.get('code')
    if (codeFromUrl) setInvitationCode(codeFromUrl.toUpperCase())
  }, [searchParams])
  const [invitation, setInvitation] = useState<{ id: string; trip_id: string | null } | null>(null)
  const [validatingCode, setValidatingCode] = useState(false)
  const [codeError, setCodeError] = useState<string | null>(null)

  // Account mode + profile form
  const [accountMode, setAccountMode] = useState<AccountMode>('otp')
  const [email, setEmail] = useState('')
  const [confirmEmail, setConfirmEmail] = useState('')
  const [password, setPassword] = useState('')
  const [firstName, setFirstName] = useState('')
  const [lastName, setLastName] = useState('')

  // Field-level validation errors (Form & Flow Standard: submitting invalid
  // input must show inline, role="alert" text under the offending field --
  // never a silent no-op).
  const [emailError, setEmailError] = useState<string | null>(null)
  // Real-incident guard (2026-07-26): a typo'd signup email with no working
  // inbox means the confirmation mail never arrives and the account is
  // unrecoverable -- the invite reads as "used" forever. The confirm field
  // catches the typo before the account is ever created.
  const [confirmEmailError, setConfirmEmailError] = useState<string | null>(null)
  const [passwordError, setPasswordError] = useState<string | null>(null)
  const [firstNameError, setFirstNameError] = useState<string | null>(null)
  const [lastNameError, setLastNameError] = useState<string | null>(null)

  // Avatar system v2 (UX_REDESIGN.md "Avatar system v2"): same three-tab
  // Photo/Icons/Emoji picker as ProfileModal, so the account-creation avatar
  // UI matches profile editing instead of only offering the legacy emoji
  // builder. Defaults to "icons" (the new primary), not "emoji" (legacy) --
  // there's no existing avatar to preserve at signup, unlike ProfileModal's
  // `initialTabFor(user)`.
  const [avatarTab, setAvatarTab] = useState<AvatarTab>('icons')
  // Collapsed by default (Form & Flow Standard, "compact by default"): the
  // picker takes ~2/3 of the details screen otherwise, and most users are
  // happy with the default icon. Tapping the summary row expands the full
  // tab control + picker body.
  const [avatarExpanded, setAvatarExpanded] = useState(false)
  const [pendingPhotoFile, setPendingPhotoFile] = useState<File | null>(null)
  const [iconChoice, setIconChoice] = useState<{ icon: AvatarIconName; bgColor: string }>(DEFAULT_ICON)
  const [avatarData, setAvatarData] = useState<AvatarData>(DEFAULT_EMOJI_AVATAR)
  // What actually got saved once finalizeAccount runs -- passed to Welcome
  // so its hero avatar matches whichever tab (photo/icon/emoji) was used,
  // instead of Welcome only ever knowing how to render the emoji shape.
  const [savedAvatarUrl, setSavedAvatarUrl] = useState<string | null>(null)
  const [savedAvatarData, setSavedAvatarData] = useState<AnyAvatarData | null>(null)

  const [signupError, setSignupError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  // Set when the auth user exists but finalizeAccount failed (profile
  // update / invitation consumption) -- drives the "Try again" button so
  // the user is never silently advanced past a half-created account.
  const [finalizeRetryUserId, setFinalizeRetryUserId] = useState<string | null>(null)

  // OTP verify step
  const [otpCode, setOtpCode] = useState('')
  const [otpError, setOtpError] = useState<string | null>(null)
  // Set when the account exists but the first email could not be sent, and for the "Send the code again" button.
  const [otpNotice, setOtpNotice] = useState<string | null>(null)
  const [resendWait, setResendWait] = useState(0)
  // The password is saved only after the emailed code is verified (see lib/verifySignup.ts). If that fails the account
  // stands and the welcome screen is shown in its code-sign-in wording (it says a password can be added from the profile).
  const [passwordNote, setPasswordNote] = useState<string | null>(null)
  useEffect(() => {
    if (resendWait <= 0) return
    const t = setTimeout(() => setResendWait((n) => n - 1), 1000)
    return () => clearTimeout(t)
  }, [resendWait])

  // Where "sign in" takes someone who already has an account: through the login page and back to the invitation, so it is not lost.
  const linkCode = invitationCode.trim()
  const signInState = linkCode ? { from: { pathname: `/join/${encodeURIComponent(linkCode)}` } } : undefined

  // Someone already signed in who opens a sign-up link needs no account: the invitation page joins them in one tap. Only on arrival: the
  // person who signs in during this flow (by verifying their code) is past the first step.
  const codeInUrl = searchParams.get('code')?.trim()
  const alreadySignedIn = !authLoading && !!user && step === 'invitation' && !!codeInUrl
  useEffect(() => {
    if (alreadySignedIn && codeInUrl) navigate(`/join/${encodeURIComponent(codeInUrl.toUpperCase())}`, { replace: true })
  }, [alreadySignedIn, codeInUrl, navigate])

  // Draft persistence for the details step (P5): keyed per invitation code
  // so different invite links never collide. Restoration only works when
  // the code arrived via URL (see lazy init above) -- a manually-typed code
  // means the key isn't known until the user has already typed it, so
  // there's nothing to restore on that particular mount; a low-risk
  // tradeoff since real invites are almost always clicked links, not
  // hand-typed codes.
  const draftKey = `signup-details:${invitationCode || 'no-code'}`
  const { values: draft, setValues: setDraft, clearDraft: clearSignupDraft, isRestored } = useFormDraft<SignupDraftValues>(
    draftKey,
    EMPTY_DRAFT,
    { enabled: invitationCode.length > 0 }
  )

  // One-time hydration from the restored draft into the individual field
  // states that the rest of this component (and its many handlers) reads
  // directly -- keeps the existing field-by-field structure intact instead
  // of a risky full refactor to a single values object.
  useEffect(() => {
    if (!isRestored) return
    setEmail(draft.email)
    setConfirmEmail(draft.confirmEmail)
    setFirstName(draft.firstName)
    setLastName(draft.lastName)
    setAvatarTab(draft.avatarTab)
    setIconChoice(draft.iconChoice)
    setAvatarData(draft.avatarData)
    // Only ever hydrate once, right after restoration is detected.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isRestored])

  // Signup is a full page, not a closable modal -- only the beforeunload
  // half of this hook is relevant here (no confirm-discard sheet to render).
  const isDirty =
    (step === 'details' || step === 'otp-verify') &&
    Boolean(email.trim() || firstName.trim() || lastName.trim() || password)
  useUnsavedChangesGuard(isDirty)

  // Local preview for the pending photo file (not draft-persisted -- File
  // objects aren't JSON-serializable) so the compact avatar summary row can
  // show it even before upload happens in finalizeAccount.
  const photoPreviewUrl = useMemo(() => {
    if (avatarTab !== 'photo' || !pendingPhotoFile) return null
    return URL.createObjectURL(pendingPhotoFile)
  }, [avatarTab, pendingPhotoFile])
  useEffect(() => {
    return () => {
      if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl)
    }
  }, [photoPreviewUrl])

  const handleValidateCode = async (e: FormEvent) => {
    e.preventDefault()
    const typedCode = filledValue(e.target, 'invitation-code').toUpperCase()
    setInvitationCode(typedCode)
    setCodeError(null)

    const codeToValidate = typedCode.trim()
    const requiredErr = validateRequired(codeToValidate, 'Invitation code')
    if (requiredErr) {
      setCodeError(requiredErr)
      focusFirstProblem(e.target, [['invitation-code', requiredErr]])
      return
    }

    setValidatingCode(true)
    try {
      // The server checks the code (exists, not expired, not used up, not cancelled, not locked out).
      const result = await checkInvitation(codeToValidate)
      if (!result.ok) {
        setCodeError(signupErrorMessage(result.code))
        return
      }

      setInvitation({ id: result.invitationId, trip_id: result.tripId })
      setStep('details')
    } catch {
      setCodeError(signupErrorMessage('unavailable'))
    } finally {
      setValidatingCode(false)
    }
  }

  /**
   * Finish account creation once we have a signed-in person (their emailed code has been verified). Safe to repeat: the "Try again" path re-runs it whole
   * (the profile update rewrites the same values, and accepting the invitation twice is fine for the same person).
   */
  const finalizeAccount = async (userId: string) => {
    if (!invitation) return

    // Avatar system v2: mirrors ProfileModal.handleSubmit's branching. Photo
    // upload can only happen now (not in signUp's options.data) because it
    // needs the real userId for the storage path -- a failed upload must
    // not block account creation, so it's caught and reported rather than
    // thrown.
    const update: Record<string, unknown> = {
      first_name: firstName,
      last_name: lastName,
      full_name: `${firstName} ${lastName}`,
    }

    if (avatarTab === 'photo' && pendingPhotoFile) {
      try {
        const publicUrl = await processAndUploadAvatar(pendingPhotoFile, userId)
        update.avatar_url = publicUrl
        setSavedAvatarUrl(publicUrl)
      } catch (err) {
        reportError(err, 'signup:avatar-upload')
      }
    } else if (avatarTab === 'icons') {
      const iconData: AnyAvatarData = { type: 'icon', icon: iconChoice.icon, bgColor: iconChoice.bgColor }
      update.avatar_data = iconData
      update.avatar_url = null
      setSavedAvatarData(iconData)
    } else if (avatarTab === 'emoji') {
      update.avatar_data = avatarData
      update.avatar_url = null
      setSavedAvatarData(avatarData)
    }

    const result = await finalizeSignup({ userId, code: invitationCode.trim(), profileUpdate: update })

    if (!result.ok) {
      // Visible error + retry instead of silently advancing to welcome
      // with a half-created account. The auth user already exists, so the
      // retry only re-runs the finalize writes.
      setFinalizeRetryUserId(userId)
      const message = `${result.errors.join(' ')} Your account was created — tap Try again to finish setting it up.`
      if (step === 'otp-verify') {
        setOtpError(message)
      } else {
        setSignupError(message)
      }
      return
    }

    setFinalizeRetryUserId(null)
    clearPendingSignup()
    clearSignupDraft()
    setStep('welcome')
  }

  const handleRetryFinalize = async () => {
    if (!finalizeRetryUserId) return
    setSignupError(null)
    setOtpError(null)
    setLoading(true)
    try {
      await finalizeAccount(finalizeRetryUserId)
    } catch {
      const message = "Couldn't do that. Try again."
      if (step === 'otp-verify') setOtpError(message)
      else setSignupError(message)
    } finally {
      setLoading(false)
    }
  }

  /**
   * Initial `avatar_data` sent as auth signup metadata (raw_user_meta_data,
   * consumed by the not-migration-tracked new-user trigger that creates the
   * `public.users` row -- see `finalizeAccount`, which always overwrites it
   * right after with the authoritative value). Photo has no representation
   * here since it needs the real userId to upload to; `finalizeAccount`
   * handles it exclusively once the account exists.
   */
  const avatarMetadataForSignup = (): Record<string, unknown> | undefined => {
    if (avatarTab === 'icons') {
      return { type: 'icon', icon: iconChoice.icon, bgColor: iconChoice.bgColor }
    }
    if (avatarTab === 'emoji') {
      return avatarData as unknown as Record<string, unknown>
    }
    return undefined
  }

  /**
   * The details step's text boxes, read as they are now (a password manager may have filled them unheard), kept in state and
   * checked: both modes need names and an email, password mode a password too. Returns null after saying what is wrong and
   * moving to the first such box.
   */
  const readDetails = (form: EventTarget) => {
    const filled = {
      email: filledValue(form, 'email'),
      confirmEmail: filledValue(form, 'confirm-email'),
      password: accountMode === 'password' ? filledValue(form, 'new-password') : password,
      firstName: filledValue(form, 'given-name'),
      lastName: filledValue(form, 'family-name'),
    }
    setEmail(filled.email)
    setConfirmEmail(filled.confirmEmail)
    setPassword(filled.password)
    setFirstName(filled.firstName)
    setLastName(filled.lastName)
    setDraft((prev) => ({ ...prev, email: filled.email, confirmEmail: filled.confirmEmail, firstName: filled.firstName, lastName: filled.lastName }))

    const emailErr = validateEmail(filled.email)
    // Only check the confirmation against the primary email once the
    // primary is itself well-formed -- otherwise a malformed primary email
    // would surface a confusing "don't match" error on the confirm field
    // instead of pointing at the actual problem.
    const confirmEmailErr = emailErr ? null : validateEmailConfirmation(filled.email, filled.confirmEmail)
    const firstNameErr = validateRequired(filled.firstName, 'First name')
    const lastNameErr = validateRequired(filled.lastName, 'Last name')
    const passwordErr = accountMode === 'password' ? validatePassword(filled.password) : null
    setEmailError(emailErr)
    setConfirmEmailError(confirmEmailErr)
    setFirstNameError(firstNameErr)
    setLastNameError(lastNameErr)
    setPasswordError(passwordErr)
    // In the order the boxes are drawn.
    const problems = [
      ['email', emailErr],
      ['confirm-email', confirmEmailErr],
      ['new-password', passwordErr],
      ['given-name', firstNameErr],
      ['family-name', lastNameErr],
    ] as const
    if (problems.every(([, problem]) => !problem)) return filled
    focusFirstProblem(form, problems)
    return null
  }

  // Both modes start the same way: the server creates the account (unconfirmed, no password yet) and emails a 6-digit code.
  // Proving the address with that code is the next step in both modes; in password mode the password is saved right after it.
  const handleCreateAccount = async (e: FormEvent) => {
    e.preventDefault()
    const filled = readDetails(e.target)
    setSignupError(null)
    if (!filled) return

    setLoading(true)
    try {
      if (!invitation) {
        setSignupError(signupErrorMessage('invalid_code'))
        return
      }
      const result = await requestInviteSignup({
        code: invitationCode.trim(),
        email: filled.email.trim(),
        firstName: filled.firstName.trim(),
        lastName: filled.lastName.trim(),
        avatarData: avatarMetadataForSignup() ?? null,
      })
      if (!result.ok) {
        setSignupError(signupErrorMessage(result.code))
        return
      }
      // So that clicking the emailed link instead of typing the code still finishes the job (AuthCallback reconciles it).
      storePendingSignup({
        invitationId: result.invitationId,
        code: invitationCode.trim(),
        email: filled.email.trim(),
        tripId: result.tripId,
        firstName: filled.firstName,
        lastName: filled.lastName,
        avatarData: (avatarMetadataForSignup() as AnyAvatarData | undefined) ?? null,
      })
      setInvitation({ id: result.invitationId, trip_id: result.tripId })
      setOtpCode('')
      setOtpError(null)
      setOtpNotice(result.emailSent ? null : 'We couldn’t send your code just now. Tap “Send the code again”.')
      setResendWait(RESEND_COOLDOWN_SECONDS)
      setStep('otp-verify')
    } catch {
      setSignupError(signupErrorMessage('unavailable'))
    } finally {
      setLoading(false)
    }
  }

  const handleResendCode = async () => {
    if (resendWait > 0) return
    setOtpError(null)
    setOtpNotice(null)
    setLoading(true)
    try {
      const { error } = await supabase.auth.resend({ type: 'signup', email: email.trim() })
      if (error) setOtpError(resendErrorMessage(error.message))
      else setOtpNotice('We’ve sent you a new code.')
      setResendWait(RESEND_COOLDOWN_SECONDS)
    } catch {
      setOtpError(resendErrorMessage(undefined))
    } finally {
      setLoading(false)
    }
  }

  const handleVerifySignupOtp = async (e: FormEvent) => {
    e.preventDefault()
    // The emailed code already worked and only finishing failed: it cannot be verified twice, so tapping the main button again means "try again".
    if (finalizeRetryUserId) {
      await handleRetryFinalize()
      return
    }
    setOtpError(null)
    setLoading(true)
    try {
      // Re-check the invitation first: minutes may have passed, and the link may have been used up or cancelled meanwhile.
      const still = await checkInvitation(invitationCode.trim())
      if (!still.ok && still.code !== 'network' && still.code !== 'unavailable' && still.code !== 'too_many') {
        clearPendingSignup()
        setOtpError(signupErrorMessage(still.code))
        return
      }

      const outcome = await completeSignupVerification(
        { email: email.trim(), code: otpCode.trim(), mode: accountMode, password },
        {
          verifyOtp: async (addr, code) => {
            const { user, error } = await verifyEmailOtp(addr, code)
            return { userId: user?.id ?? null, errorMessage: error?.message }
          },
          setPassword: async (pw) => {
            const { error } = await supabase.auth.updateUser({ password: pw })
            return { errorMessage: error?.message }
          },
        },
      )
      if (!outcome.ok) {
        setOtpError(outcome.message)
        return
      }
      setPasswordNote(outcome.passwordNote)
      await finalizeAccount(outcome.userId)
    } catch {
      setOtpError(signupErrorMessage('unavailable'))
    } finally {
      setLoading(false)
    }
  }

  if (step === 'welcome') {
    return (
      <>
      {passwordNote && (
        <p role="status" className="mx-auto max-w-md px-4 pt-4 text-center text-body text-[var(--text-secondary)]">
          {passwordNote}
        </p>
      )}
      <Welcome
        firstName={firstName}
        avatarUrl={savedAvatarUrl}
        avatarData={savedAvatarData}
        tripId={invitation?.trip_id}
        // Invitation tied to a trip → land INSIDE that trip (its Today
        // space shows the RSVP card), not on the dashboard (UX_REDESIGN
        // Part 2 "Invite → join funnel").
        onContinue={() => navigate(invitation?.trip_id ? `/${invitation.trip_id}` : '/')}
      />
      </>
    )
  }

  const stepperSteps = [
    { key: 'invitation', label: 'Invitation' },
    { key: 'details', label: 'Details' },
    { key: 'otp-verify', label: 'Verify' },
  ]

  const compactAvatarPreview =
    avatarTab === 'icons' ? { type: 'icon' as const, icon: iconChoice.icon, bgColor: iconChoice.bgColor } : avatarData

  return (
    <AuthLayout
      title={step === 'invitation' ? 'You’re invited' : step === 'otp-verify' ? 'Check your email' : 'Create your account'}
      subtitle={
        step === 'invitation'
          ? 'Enter your invitation code to get started'
          : step === 'otp-verify'
            ? `Enter the code we sent to ${email}`
            : 'Set up your profile and avatar'
      }
    >
      <Stepper steps={stepperSteps} current={step} size="sm" />
      {step === 'invitation' && (
        <Card>
          <Card.Content>
            <form onSubmit={handleValidateCode} className="space-y-4" noValidate>
              <Input
                label="Invitation code"
                name="invitation-code"
                type="text"
                value={invitationCode}
                onChange={(e) => {
                  setInvitationCode(e.target.value.toUpperCase())
                  setCodeError(null)
                }}
                placeholder="e.g. ABCD1234"
                required
                disabled={validatingCode}
                helperText="Capital or small letters both work."
                error={codeError ?? undefined}
                autoFocus
              />
              <Button type="submit" variant="primary" fullWidth isLoading={validatingCode}>
                Continue
              </Button>
            </form>
          </Card.Content>
          <Card.Footer>
            <p className="w-full text-center text-body text-[var(--text-secondary)]">
              Already have an account?{' '}
              <Link to="/login" state={signInState} className={INLINE_LINK}>
                Sign in
              </Link>
            </p>
          </Card.Footer>
        </Card>
      )}

      {step === 'details' && (
        <Card>
          <Card.Content>
            <form onSubmit={handleCreateAccount} className="space-y-4" noValidate>
              {signupError && (
                <Banner
                  tone="danger"
                  role="alert"
                  action={
                    finalizeRetryUserId ? (
                      <Button variant="secondary" size="sm" onClick={handleRetryFinalize} isLoading={loading}>
                        Try again
                      </Button>
                    ) : undefined
                  }
                >
                  {signupError}
                </Banner>
              )}

              <SegmentedControl
                fullWidth
                value={accountMode}
                onChange={setAccountMode}
                options={[
                  { value: 'otp', label: 'Email code' },
                  { value: 'password', label: 'Set a password' },
                ]}
              />

              {/* Real-incident note (2026-07-26): two users have been
                  permanently locked out after typo'ing this field -- the
                  confirmation email never arrived and the invite then read
                  as used/expired with no recovery path. Short and upfront
                  rather than buried in helper text. */}
              <div className="flex items-start gap-3 rounded-card bg-[var(--surface-sunken)] px-4 py-3">
                <Icon name="mail" size={20} className="text-[var(--text-secondary)]" />
                <p className="text-body text-[var(--text-secondary)]">
                  Use an email you can actually check — we’ll send a 6-digit code there to confirm it’s you, and you’ll need it to sign back in later.
                </p>
              </div>

              <Input
                id="signup-email"
                name="email"
                label="Email"
                type="email"
                inputMode="email"
                autoComplete="email"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value)
                  setEmailError(null)
                  // A confirm-field mismatch may no longer apply once the
                  // primary email changes -- clear the stale error instead
                  // of leaving it on screen; it's re-checked on the confirm
                  // field's own blur and again on submit.
                  setConfirmEmailError(null)
                  setDraft((prev) => ({ ...prev, email: e.target.value }))
                }}
                placeholder="you@example.com"
                required
                disabled={loading}
                error={emailError ?? undefined}
              />

              <Input
                id="signup-confirm-email"
                name="confirm-email"
                label="Confirm email"
                type="email"
                inputMode="email"
                // "email", not "off": letting the password manager fill this
                // from the same saved value keeps the two fields consistent
                // instead of fighting the very autofill that helps prevent
                // typos in the first place.
                autoComplete="email"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                value={confirmEmail}
                onChange={(e) => {
                  setConfirmEmail(e.target.value)
                  setConfirmEmailError(null)
                  setDraft((prev) => ({ ...prev, confirmEmail: e.target.value }))
                }}
                onBlur={(e) => {
                  // Validate on blur, not on every keystroke -- flagging a
                  // "mismatch" while the user is still mid-typing the second
                  // copy is just noise until they've actually finished.
                  const again = e.currentTarget.value
                  if (!again) return
                  setConfirmEmailError(validateEmailConfirmation(filledValue(e.currentTarget.form, 'email'), again))
                }}
                placeholder="you@example.com"
                required
                disabled={loading}
                error={confirmEmailError ?? undefined}
              />

              {accountMode === 'password' && (
                <Input
                  id="signup-password"
                  name="new-password"
                  label="Password"
                  type="password"
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value)
                    setPasswordError(null)
                  }}
                  placeholder="••••••••"
                  required
                  disabled={loading}
                  helperText={passwordError ? undefined : 'Minimum 6 characters — you can also add this later in your profile'}
                  error={passwordError ?? undefined}
                />
              )}

              <Input
                id="signup-first-name"
                name="given-name"
                label="First name"
                type="text"
                autoComplete="given-name"
                value={firstName}
                onChange={(e) => {
                  setFirstName(e.target.value)
                  setFirstNameError(null)
                  setDraft((prev) => ({ ...prev, firstName: e.target.value }))
                }}
                required
                disabled={loading}
                error={firstNameError ?? undefined}
              />
              <Input
                id="signup-last-name"
                name="family-name"
                label="Last name"
                type="text"
                autoComplete="family-name"
                value={lastName}
                onChange={(e) => {
                  setLastName(e.target.value)
                  setLastNameError(null)
                  setDraft((prev) => ({ ...prev, lastName: e.target.value }))
                }}
                required
                disabled={loading}
                error={lastNameError ?? undefined}
              />

              <div className="overflow-hidden rounded-card border border-[var(--border-subtle)]">
                {/* Closed to begin with: somebody who doesn't care gets the default icon and carries on. */}
                <Disclosure
                  title={
                    <span className="flex items-center gap-3">
                      <Avatar
                        size="md"
                        alt="Your avatar"
                        avatarUrl={avatarTab === 'photo' ? photoPreviewUrl : undefined}
                        avatarData={avatarTab === 'photo' ? undefined : compactAvatarPreview}
                        fallback={firstName ? firstName.charAt(0) : undefined}
                      />
                      Avatar
                    </span>
                  }
                  meta={avatarExpanded ? 'Choose your avatar' : 'We picked a default. Tap to change it.'}
                  open={avatarExpanded}
                  onOpenChange={(open) => {
                    if (!loading) setAvatarExpanded(open)
                  }}
                >
                  <div className="space-y-3 px-3 pb-3">
                    <SegmentedControl
                      size="sm"
                      fullWidth
                      value={avatarTab}
                      onChange={(v) => {
                        setAvatarTab(v)
                        setDraft((prev) => ({ ...prev, avatarTab: v }))
                      }}
                      options={[
                        { value: 'photo', label: 'Photo' },
                        { value: 'icons', label: 'Icons' },
                        { value: 'emoji', label: 'Emoji' },
                      ]}
                    />

                    {avatarTab === 'photo' && (
                      <AvatarPhotoPicker
                        currentUrl={null}
                        onFileReady={setPendingPhotoFile}
                        disabled={loading}
                      />
                    )}

                    {avatarTab === 'icons' && (
                      <AvatarIconPicker
                        icon={iconChoice.icon}
                        bgColor={iconChoice.bgColor}
                        onChange={(v) => {
                          setIconChoice(v)
                          setDraft((prev) => ({ ...prev, iconChoice: v }))
                        }}
                        disabled={loading}
                      />
                    )}

                    {avatarTab === 'emoji' && (
                      <AvatarBuilder
                        value={avatarData}
                        onChange={(v) => {
                          setAvatarData(v)
                          setDraft((prev) => ({ ...prev, avatarData: v }))
                        }}
                        disabled={loading}
                      />
                    )}

                    {/* Live preview of what will actually render app-wide --
                        matches ProfileModal's avatar preview pattern (Photo
                        tab already has its own crop preview above). */}
                    {avatarTab !== 'photo' && (
                      <div className="flex items-center justify-center gap-3 rounded-control bg-[var(--surface-sunken)] p-3">
                        <Avatar size="lg" alt="Preview" avatarData={compactAvatarPreview} />
                        <span className="text-meta text-[var(--text-muted)]">This is how you'll appear to others</span>
                      </div>
                    )}
                  </div>
                </Disclosure>
              </div>

              <div className="flex gap-3">
                <Button type="button" variant="secondary" onClick={() => setStep('invitation')} disabled={loading}>
                  Back
                </Button>
                <Button type="submit" variant="primary" fullWidth isLoading={loading}>
                  Send my code
                </Button>
              </div>
            </form>
          </Card.Content>
        </Card>
      )}

      {step === 'otp-verify' && (
        <Card>
          <Card.Content>
            <form onSubmit={handleVerifySignupOtp} className="space-y-4" noValidate>
              {otpError && (
                <Banner
                  tone="danger"
                  role="alert"
                  action={
                    finalizeRetryUserId ? (
                      <Button variant="secondary" size="sm" onClick={handleRetryFinalize} isLoading={loading}>
                        Try again
                      </Button>
                    ) : undefined
                  }
                >
                  {otpError}
                </Banner>
              )}
              {otpNotice && (
                <p className="text-body text-[var(--text-secondary)]" role="status">
                  {otpNotice}
                </p>
              )}
              <Input
                id="signup-code"
                label="6-digit code"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={otpCode}
                onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, ''))}
                placeholder="123456"
                required
                disabled={loading}
                autoFocus
              />
              <Button
                type="submit"
                variant="primary"
                fullWidth
                isLoading={loading}
                missing={otpCode.length !== 6 && !finalizeRetryUserId ? { text: 'Enter the 6-digit code.', field: 'signup-code' } : null}
              >
                Verify and create my account
              </Button>
              <div className="space-y-2 text-center text-body text-[var(--text-secondary)]">
                <Button variant="quiet" fullWidth onClick={handleResendCode} disabled={loading || resendWait > 0}>
                  {resendWait > 0 ? `Send the code again (${resendWait}s)` : 'Send the code again'}
                </Button>
                <p>No email after a minute? Check your spam folder.</p>
                <p>
                  If you already have an account,{' '}
                  <Link to="/login" state={signInState} className="font-medium text-[var(--text-action)] underline">
                    sign in instead
                  </Link>{' '}
                  — your invitation is kept.
                </p>
              </div>
              <Button variant="quiet" fullWidth onClick={() => setStep('details')} disabled={loading}>
                Back
              </Button>
            </form>
          </Card.Content>
        </Card>
      )}

      {step === 'invitation' && (
        <p className="text-center text-meta text-[var(--text-muted)]">
          Don’t have an invitation code? Ask the organiser who invited you.
        </p>
      )}
    </AuthLayout>
  )
}
