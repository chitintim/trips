import { useState } from 'react'
import { Banner, ConfirmDiscardSheet, Input, Modal, SheetForm } from '../../../components/ui'
import { supabase } from '../../../lib/supabase'
import { friendlyMessage } from '../../../lib/errors/friendlyError'
import { useUnsavedChangesGuard } from '../../../lib/forms'
import { validateEmail } from '../../auth/lib/validation'

/**
 * Changing the sign-in email is its own sheet: it goes through supabase.auth.updateUser(), which only sends a confirmation link and does NOT touch
 * auth.users.email (let alone public.users.email) until the person clicks it. A failed name save must never block or repeat a confirmation already sent.
 * public.users.email catches up on its own once the change is confirmed (DB trigger, see 20260726051224_sync_user_email_on_change.sql).
 */
export function EmailAddressSheet({ email, onClose }: { email: string; onClose: () => void }) {
  const [newEmail, setNewEmail] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [sentTo, setSentTo] = useState<string | null>(null)
  const { confirmClose, guardProps } = useUnsavedChangesGuard(newEmail.trim() !== '')

  const send = async () => {
    const trimmed = newEmail.trim()
    setError(null)
    setSentTo(null)
    if (!trimmed) {
      setError('Enter a new email address')
      return
    }
    if (trimmed.toLowerCase() === email.toLowerCase()) {
      setError("That's already your email address")
      return
    }
    setSending(true)
    try {
      const { error } = await supabase.auth.updateUser({ email: trimmed })
      if (error) {
        setError(friendlyMessage(error))
        return
      }
      setSentTo(trimmed)
      setNewEmail('')
    } catch (err) {
      setError(friendlyMessage(err))
    } finally {
      setSending(false)
    }
  }

  return (
    <Modal isOpen onClose={() => confirmClose(onClose)} title="Email address">
      <SheetForm
        onSubmit={send}
        submitLabel="Send confirmation"
        pending={sending}
        missing={
          !newEmail.trim()
            ? { text: 'Add your new email address.', field: 'new-email' }
            : validateEmail(newEmail)
              ? { text: 'Enter a valid email address.', field: 'new-email' }
              : null
        }
        autoFocusSingleField={false}
      >
        <p className="break-words text-body text-[var(--text-primary)]">
          Signed in as <strong>{email}</strong>
        </p>
        {error && <Banner tone="danger" role="alert">{error}</Banner>}
        {sentTo && (
          <Banner tone="success" role="status">
            We've sent a confirmation link to <strong>{sentTo}</strong>. Your sign-in email stays <strong>{email}</strong> until you click it — if this
            project also requires confirming from your current inbox, check that one too.
          </Banner>
        )}
        <Input
          id="new-email"
          label="New email address"
          type="email"
          value={newEmail}
          onChange={(e) => {
            setNewEmail(e.target.value)
            setError(null)
            setSentTo(null)
          }}
          placeholder="new-email@example.com"
          disabled={sending}
        />
      </SheetForm>
      <ConfirmDiscardSheet isOpen={guardProps.showConfirm} onKeep={guardProps.onKeep} onDiscard={guardProps.onDiscard} />
    </Modal>
  )
}
