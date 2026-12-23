import { useEffect, useState } from 'react'
import { Button, Markdown, Modal } from '../../../components/ui'

/** Seconds before the popup dismisses itself (the user has seen it — same DB dismissal as "Got it"). */
const AUTO_CLOSE_SECONDS = 10

/** The popup itself, loaded only when there is something to announce (it brings the Markdown renderer with it). */
export function AnnouncementPopup({ title, body, onDismiss }: { title: string; body: string; onDismiss: () => void }) {
  const [secondsLeft, setSecondsLeft] = useState(AUTO_CLOSE_SECONDS)

  useEffect(() => {
    const interval = setInterval(() => setSecondsLeft((s) => s - 1), 1000)
    return () => clearInterval(interval)
  }, [])

  useEffect(() => {
    if (secondsLeft === 0) onDismiss()
  }, [secondsLeft, onDismiss])

  return (
    <Modal
      isOpen
      onClose={onDismiss}
      title={title}
      size="sm"
      footer={
        <Button type="button" variant="primary" fullWidth onClick={onDismiss}>
          Got it{secondsLeft > 0 ? ` (${secondsLeft})` : ''}
        </Button>
      }
    >
      <Markdown className="text-body text-[var(--text-secondary)]">{body}</Markdown>
    </Modal>
  )
}
