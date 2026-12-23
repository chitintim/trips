// one-primary: Share is filled where the phone can share, Copy where it cannot
import { useState } from 'react'
import { canShare, shareText } from '../../../lib/share/share'
import { copyText } from '../../../lib/share/copyText'
import { Button } from '../Button'
import { Modal } from '../Modal'
import { SheetFooter } from '../Modal'
import { TextArea } from '../TextArea'
import { useToast } from '../Toast'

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
  /** After it was shared, copied or emailed (not when the share sheet was closed again). */
  onSent?: (how: 'shared' | 'copied' | 'emailed') => void
}

/**
 * One ready message the person sends themselves, in their own chat app: Share where the phone has a share sheet, and Copy. Used for reminders, changes to the
 * trip and "who pays whom". The app sends nothing by itself.
 */
export function ShareMessageSheet({ onClose, title, message, intro, emailGroup, onSent }: ShareMessageSheetProps) {
  const [text, setText] = useState(message)
  const { showToast } = useToast()
  const sharing = canShare()
  const missing = text.trim() ? null : { text: 'Write a message.', field: 'share-message' }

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
    try {
      await emailGroup?.send(text.trim())
      showToast({ type: 'success', message: "It will be in the next daily email" })
      onSent?.('emailed')
      onClose()
    } catch (err) {
      showToast({ type: 'error', message: "Couldn't add it to the email", description: err instanceof Error ? err.message : undefined })
    }
  }

  return (
    <Modal isOpen onClose={onClose} title={title} size="md">
      <div className="space-y-4">
        {intro && <p className="text-body text-[var(--text-secondary)]">{intro}</p>}
        <TextArea id="share-message" label="Message" value={text} onChange={(e) => setText(e.target.value)} rows={6} helperText="Change anything you like. You send it yourself." />
      </div>
      <SheetFooter>
        <div className="space-y-2">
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
        </div>
      </SheetFooter>
    </Modal>
  )
}
