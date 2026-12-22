import { useState } from 'react'
import { Modal } from './ui/Modal'
import { Button } from './ui/Button'

function isInstalled(): boolean {
  return (
    window.matchMedia?.('(display-mode: standalone)').matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true
  )
}

/** A quiet line that opens how-to steps when asked. Never opens on its own; hidden once the app is installed. */
export function HomeScreenHelp() {
  const [open, setOpen] = useState(false)
  if (isInstalled()) return null

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="min-h-11 text-sm text-[var(--text-secondary)] underline hover:text-[var(--text-primary)]"
      >
        Add Trips to your Home Screen
      </button>

      <Modal isOpen={open} onClose={() => setOpen(false)} title="Add Trips to your Home Screen" size="sm">
        <div className="space-y-4 text-sm text-[var(--text-secondary)]">
          <p>
            <strong className="text-[var(--text-primary)]">iPhone or iPad:</strong> in Safari, tap the Share button (the
            square with an arrow pointing up), then Add to Home Screen, then Add.
          </p>
          <p>
            <strong className="text-[var(--text-primary)]">Android:</strong> in Chrome, open the ⋮ menu, then tap Add to
            Home screen or Install app.
          </p>
          <div className="flex justify-end">
            <Button type="button" variant="primary" onClick={() => setOpen(false)}>
              Got it
            </Button>
          </div>
        </div>
      </Modal>
    </>
  )
}
