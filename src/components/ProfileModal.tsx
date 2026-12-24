import { saveProfile } from '../features/account/lib/profileWrites'
import { useEffect, useState, FormEvent } from 'react'
import { useLocation } from 'react-router-dom'
import { WhatOthersSee } from '../features/account/components/WhatOthersSee'
import { Modal, Button, Input, SegmentedControl, ConfirmDiscardSheet, Avatar, Banner, Card, Icon, Row } from './ui'
import { AvatarBuilder } from './AvatarBuilder'
import { HomeScreenHelp } from './HomeScreenHelp'
import { AvatarIconPicker } from './AvatarIconPicker'
import { AvatarPhotoPicker } from './AvatarPhotoPicker'
import { useUnsavedChangesGuard } from '../lib/forms'
import { processAndUploadAvatar } from '../lib/avatarUpload'
import { resolveAvatar, type AvatarIconName } from './ui/Avatar'
import { AvatarData, AVATAR_BG_COLORS, User } from '../types'
import { buildProfileUpdate } from '../features/account/lib/profileUpdate'
import { friendlyMessage } from '../lib/errors/friendlyError'
import { EmailAddressSheet } from '../features/account/components/EmailAddressSheet'
import { MyDataSection } from '../features/account/components/MyDataSection'
import { EmailText } from '../features/account/components/EmailText'
import { ProfileSettings } from '../features/account/components/ProfileSettings'
import { SignOutRow } from '../features/account/components/SignOutRow'
import { CalendarLinkSheet } from '../features/calendar/CalendarLinkPanel'
import { PaymentDetailsSheet } from '../features/expenses/settle-up/PaymentDetailsSheet'

interface ProfileModalProps {
  isOpen: boolean
  onClose: () => void
  user: User
  onUpdate: () => void
}

type AvatarTab = 'photo' | 'icons' | 'emoji'

const DEFAULT_EMOJI: AvatarData = { emoji: '😊', accessory: null, bgColor: AVATAR_BG_COLORS[0].value } // design-ok: the saved default avatar
const DEFAULT_ICON: { icon: AvatarIconName; bgColor: string } = { icon: 'mountain', bgColor: AVATAR_BG_COLORS[0].value }

/** localStorage key for the one-time "give your avatar a refresh" hint. */
const REFRESH_HINT_DISMISSED_KEY = 'trips:avatar-refresh-hint-dismissed'

function initialTabFor(user: User): AvatarTab {
  const resolved = resolveAvatar({ avatarUrl: user.avatar_url, avatarData: user.avatar_data })
  if (resolved.kind === 'photo') return 'photo'
  if (resolved.kind === 'icon') return 'icons'
  return 'emoji'
}

/** The visit (history entry) whose `?profile=emails` has already opened the sheet: closing it must not bring it back. */
let emailsOpenedFor: string | null = null

/** True only for the legacy pre-v2 shape: an emoji avatar with no photo. */
function isLegacyEmojiOnly(user: User): boolean {
  const resolved = resolveAvatar({ avatarUrl: user.avatar_url, avatarData: user.avatar_data })
  return resolved.kind === 'emoji' || resolved.kind === 'initials'
}

export function ProfileModal({ isOpen, onClose, user, onUpdate }: ProfileModalProps) {
  // Each of these opens as its own sheet, on top of the profile.
  const [sheet, setSheet] = useState<'email' | 'emails' | 'payment' | 'calendar' | 'seen' | null>(null)
  const closeSheet = () => setSheet(null)
  const [pictureOpen, setPictureOpen] = useState(false)
  // `/?profile=emails` (the link in the emails): Profile opens straight onto Emails and reminders.
  const { key: visit, search } = useLocation()
  useEffect(() => {
    if (!isOpen || emailsOpenedFor === visit || new URLSearchParams(search).get('profile') !== 'emails') return
    emailsOpenedFor = visit
    setSheet('emails')
  }, [isOpen, visit, search])
  const [firstName, setFirstName] = useState(user.first_name || '')
  const [lastName, setLastName] = useState(user.last_name || '')

  const [avatarTab, setAvatarTab] = useState<AvatarTab>(() => initialTabFor(user))

  // Photo tab: a freshly-picked (cropped, not-yet-uploaded) file, or null if
  // the user hasn't picked a new one this session (existing avatar_url still
  // shown via `currentUrl`). AvatarPhotoPicker owns its own preview object
  // URL and revokes it internally -- this is just the File to upload on Save.
  const [pendingPhotoFile, setPendingPhotoFile] = useState<File | null>(null)

  // Icons tab state.
  const initialIcon = (() => {
    const resolved = resolveAvatar({ avatarUrl: user.avatar_url, avatarData: user.avatar_data })
    return resolved.kind === 'icon' ? { icon: resolved.icon, bgColor: resolved.bgColor } : DEFAULT_ICON
  })()
  const [iconChoice, setIconChoice] = useState(initialIcon)

  // Emoji (legacy) tab state -- unchanged builder, kept for existing users.
  const [avatarData, setAvatarData] = useState<AvatarData>(() => {
    const data = user.avatar_data as Partial<AvatarData> | null
    return data && typeof data === 'object' && 'emoji' in data ? (data as AvatarData) : DEFAULT_EMOJI
  })

  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState(false)

  const [hintDismissed, setHintDismissed] = useState(
    () => localStorage.getItem(REFRESH_HINT_DISMISSED_KEY) === '1'
  )
  const dismissHint = () => {
    localStorage.setItem(REFRESH_HINT_DISMISSED_KEY, '1')
    setHintDismissed(true)
  }

  const isDirty =
    !success &&
    (firstName !== (user.first_name || '') ||
      lastName !== (user.last_name || '') ||
      pendingPhotoFile !== null ||
      (avatarTab === 'icons' && (iconChoice.icon !== initialIcon.icon || iconChoice.bgColor !== initialIcon.bgColor)) ||
      (avatarTab === 'emoji' && JSON.stringify(avatarData) !== JSON.stringify(user.avatar_data ?? DEFAULT_EMOJI)) ||
      (avatarTab !== initialTabFor(user)))
  const { confirmClose, guardProps } = useUnsavedChangesGuard(isOpen && isDirty)
  const handleClose = () => confirmClose(onClose)

  const missing = !firstName.trim()
    ? { text: 'Add your first name.', field: 'profile-first-name' }
    : !lastName.trim()
      ? { text: 'Add your last name.', field: 'profile-last-name' }
      : null

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (missing) return
    setError(null)
    setSuccess(false)
    setLoading(true)

    try {
      // Upload happens on Save, not on file pick -- keeps a failed/slow upload from silently leaving the modal in a half-saved state.
      const photoUrl = avatarTab === 'photo' && pendingPhotoFile ? await processAndUploadAvatar(pendingPhotoFile, user.id) : null
      // The e-mail switch has its own sheet here, so this save leaves it alone.
      const update = buildProfileUpdate({ firstName, lastName, avatarTab, iconChoice, avatarData, photoUrl })

      const { error: updateError } = await saveProfile(user.id, update)

      if (updateError) {
        setError(friendlyMessage(updateError))
        return
      }

      setSuccess(true)
      onUpdate() // Refresh user data

      // Close modal after brief success message
      setTimeout(() => {
        onClose()
        setSuccess(false)
      }, 1500)
    } catch (err) {
      setError(friendlyMessage(err))
    } finally {
      setLoading(false)
    }
  }

  const showRefreshHint = !hintDismissed && isLegacyEmojiOnly(user) && avatarTab === 'emoji'

  return (
    <Modal isOpen={isOpen} onClose={handleClose} title="Profile">
      <div className="space-y-6">
        {/* Name and picture save together; everything below opens its own sheet. */}
        <form id="profile-form" noValidate onSubmit={handleSubmit} className="space-y-4">
          {error && <Banner tone="danger" role="alert">{error}</Banner>}
          {success && <Banner tone="success" role="status">Profile updated</Banner>}

          {/* At large text the words take a line of their own rather than a column beside the cross. */}
          {showRefreshHint && (
            <Banner onDismiss={dismissHint} className="flex-wrap [&>div]:basis-[8em]">
              Add a photo or pick a travel icon.
            </Banner>
          )}

          {pictureOpen ? (
            <div className="space-y-4">
              <SegmentedControl
                fullWidth
                aria-label="Your avatar"
                value={avatarTab}
                onChange={setAvatarTab}
                options={[
                  { value: 'photo', label: 'Photo' },
                  { value: 'icons', label: 'Icons' },
                  { value: 'emoji', label: 'Emoji' },
                ]}
              />
              {avatarTab === 'photo' && (
                <AvatarPhotoPicker currentUrl={user.avatar_url} onFileReady={setPendingPhotoFile} disabled={loading} />
              )}
              {avatarTab === 'icons' && (
                <AvatarIconPicker icon={iconChoice.icon} bgColor={iconChoice.bgColor} onChange={setIconChoice} disabled={loading} />
              )}
              {avatarTab === 'emoji' && <AvatarBuilder value={avatarData} onChange={setAvatarData} disabled={loading} />}
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-4">
              <Avatar size="2xl" alt={user.full_name || user.email || 'You'} avatarUrl={user.avatar_url} avatarData={user.avatar_data} />
              <Button type="button" variant="secondary" size="sm" className="max-w-full whitespace-normal" onClick={() => setPictureOpen(true)}>
                Change photo
              </Button>
            </div>
          )}

          <Input
            id="profile-first-name"
            label="First name"
            type="text"
            value={firstName}
            onChange={(e) => setFirstName(e.target.value)}
            placeholder="Tim"
            required
            disabled={loading}
          />
          <Input
            id="profile-last-name"
            label="Last name"
            type="text"
            value={lastName}
            onChange={(e) => setLastName(e.target.value)}
            placeholder="Lam"
            required
            disabled={loading}
          />
          <Button type="submit" variant="primary" fullWidth isLoading={loading} missing={missing}>
            Save changes
          </Button>
        </form>

        <Card noPadding>
          <Row leading={<Icon name="mail" />} title="Email address" meta={user.email && <EmailText email={user.email} />} aria-haspopup="dialog" onClick={() => setSheet('email')} />
          <Row leading={<Icon name="bell" />} title="Emails and reminders" meta="Reminders for each trip, and your time zone" aria-haspopup="dialog" onClick={() => setSheet('emails')} />
          <Row leading={<Icon name="cash" />} title="How you'd like to be paid" meta="Edit payment details: Monzo, PayPal, bank and more" aria-haspopup="dialog" onClick={() => setSheet('payment')} />
          {/* One private calendar link for every trip (each trip also has its own, in the trip menu) */}
          <Row leading={<Icon name="plan" />} title="Calendar link for all your trips" aria-haspopup="dialog" onClick={() => setSheet('calendar')} />
          <Row leading={<Icon name="people" />} title="What others can see" aria-haspopup="dialog" onClick={() => setSheet('seen')} />
          <HomeScreenHelp />
        </Card>

        <MyDataSection userId={user.id} />
        <SignOutRow />
      </div>

      {/* Outside the profile's form: a submit inside a sheet must not reach it. */}
      {sheet === 'email' && <EmailAddressSheet email={user.email || ''} onClose={closeSheet} />}
      {sheet === 'emails' && (
        <Modal isOpen onClose={closeSheet} title="Emails and reminders">
          <ProfileSettings userId={user.id} emailsOn={user.email_notifications_enabled ?? undefined} onChanged={onUpdate} onDone={closeSheet} />
        </Modal>
      )}
      {sheet === 'seen' && <WhatOthersSee onClose={closeSheet} />}
      <PaymentDetailsSheet isOpen={sheet === 'payment'} onClose={closeSheet} />
      <CalendarLinkSheet tripId={null} isOpen={sheet === 'calendar'} onClose={closeSheet} />

      <ConfirmDiscardSheet isOpen={guardProps.showConfirm} onKeep={guardProps.onKeep} onDiscard={guardProps.onDiscard} />
    </Modal>
  )
}
