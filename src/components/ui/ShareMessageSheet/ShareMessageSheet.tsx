// one-primary: Share is filled where the phone can share, Copy where it cannot
import { useState } from 'react'
import { friendlyMessage } from '../../../lib/errors/friendlyError'
import { canShare, shareText } from '../../../lib/share/share'
import { copyText } from '../../../lib/share/copyText'
import { holdsSecret, looksLikeCode } from '../../../lib/share/secrets'
import { Button } from '../Button'
import { ButtonStack } from '../ButtonStack'
import { Modal } from '../Modal'
import { SheetFooter } from '../Modal'
import { TextArea } from '../TextArea'
import { useToast } from '../Toast'
import { ConfirmDiscardSheet } from '../ConfirmDiscardSheet'
import { useUnsavedChangesGuard } from '../../../lib/forms'

export interface ShareMessageSheetProps {
  onClose: () => void
  /** "Tell the group", "Remind Priya". */
  title: string
  /** The ready-written message, links included. The person may change it. Mount the sheet afresh (a `key`) for another message. */
  message: string
  /** One quiet line above the message: who it is for, or why it is offered. */
  intro?: string
  /** Also put it in everybody's next daily email. Left out when that is not possible (then the choice is not drawn). */
  emailGroup?: { send: (message: string) => Promise<void> } | null
  /** The trip's saved codes and references (`useTripSecrets`), to warn about one in the message. */
  secrets?: ReadonlyArray<string>
  /** After it was shared, copied or emailed (not when the share sheet was closed again). */
  onSent?: (how: 'shared' | 'copied' | 'emailed') => void
}

/**
 * One ready message the person sends themselves, in their own chat app: Share where the phone has a share sheet, and Copy. Used for reminders, changes to the
 * trip and "who pays whom". The app sends nothing by itself.
 */
export function ShareMessageSheet({ onClose, title, message, intro, emailGroup, secrets = [], onSent }: ShareMessageSheetProps) {
  const [text, setText] = useState(message)
  /** Why the daily email did not take it: said beside the button, and the message stays. */
  const [emailError, setEmailError] = useState<string | null>(null)
  const { showToast } = useToast()
  const sharing = canShare()
  // A message somebody has rewritten is not dropped without asking; an untouched one closes at once.
  const { confirmClose, guardProps } = useUnsavedChangesGuard(text !== message)
  const missing = text.trim() ? null : { text: 'Write a message.', field: 'share-message' }

  // Links are left out of the look: an invite link has "code=" in it, and a trip's address is digits enough to hold a door code by chance.
  const words = text.replace(/https?:\/\/\S+/g, ' ')
  const warn = holdsSecret(words, secrets) || looksLikeCode(words)

  const share = async () => {
    const how = await shareText(text.trim(), title)
    if (how === 'dismissed') return
    if (how === 'failed') return showToast({ type: 'error', message: "Couldn't share it", description: 'Select the message and copy it.' })
    if (how === 'copied') showToast({ type: 'success', message: 'Copied. Paste it into your group chat.' })
    onSent?.(how)
    onClose()
  }
  const copy = async () => {
    if (!(await copyText(text.trim()))) return showToast({ type: 'error', message: "Couldn't copy it", description: 'Select the message and copy it.' })
    showToast({ type: 'success', message: 'Copied. Paste it into your group chat.' })
    onSent?.('copied')
    onClose()
  }
  const email = async () => {
    setEmailError(null)
    try {
      await emailGroup?.send(text.trim())
      showToast({ type: 'success', message: "It will be in the next daily email" })
      onSent?.('emailed')
      onClose()
    } catch (err) {
      // E1 (a saved code in the message) says by itself why the email did not take it.
      const code = (err as { hint?: unknown }).hint === 'holds_code'
      setEmailError(code ? friendlyMessage(err) : `Couldn't add it to the email. ${err instanceof Error ? err.message : 'Try again.'}`)
    }
  }

  return (
    <>
    <Modal isOpen onClose={() => confirmClose(onClose)} title={title} size="md">
      <div className="space-y-4">
        {intro && <p className="text-body text-[var(--text-secondary)]">{intro}</p>}
        <TextArea id="share-message" label="Message" value={text} onChange={(e) => {
          setText(e.target.value)
          setEmailError(null)
        }} rows={6} aria-describedby={warn ? 'share-message-helper share-warning' : 'share-message-helper'} helperText="Change anything you like. You send it yourself." />
        {/* Always here, so that it is read out when it appears. */}
        <p id="share-warning" role="status" className={warn ? 'text-meta text-[var(--text-warn)]' : 'sr-only'}>
          {warn ? 'This looks like a code or a password. Everyone who gets this message can read it.' : ''}
        </p>
      </div>
      <SheetFooter>
        <ButtonStack>
          <Button fullWidth missing={missing} onClick={sharing ? share : copy}>
            {sharing ? 'Share' : 'Copy message'}
          </Button>
          {sharing && (
            <Button fullWidth variant="secondary" disabled={!!missing} onClick={copy}>
              Copy message
            </Button>
          )}
          {emailGroup && (
            <Button write fullWidth variant="quiet" disabled={!!missing} onClick={email}>
              Put it in the next daily email
            </Button>
          )}
          {/* A long explanation is read at 16px (review 142, 3.4). */}
          {emailError && (
            <p role="alert" className={`${emailError.length >= 120 ? 'text-body' : 'text-meta'} text-[var(--text-danger)]`}>
              {emailError}
            </p>
          )}
        </ButtonStack>
      </SheetFooter>
    </Modal>
    <ConfirmDiscardSheet isOpen={guardProps.showConfirm} onKeep={guardProps.onKeep} onDiscard={guardProps.onDiscard} />
    </>
  )
}
