import { useState } from 'react'
import { Modal } from './ui/Modal'
import { Icon } from './ui/Icon'
import { Row } from './ui/Row'

function isInstalled(): boolean {
  return (
    window.matchMedia?.('(display-mode: standalone)').matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true
  )
}

/** A row in Profile that opens how-to steps when asked. Never opens on its own; hidden once the app is installed. */
export function HomeScreenHelp() {
  const [open, setOpen] = useState(false)
  if (isInstalled()) return null

  return (
    <>
      <Row leading={<Icon name="home" />} title="Add Trips to your Home Screen" aria-haspopup="dialog" onClick={() => setOpen(true)} />

      <Modal isOpen={open} onClose={() => setOpen(false)} title="Add Trips to your Home Screen" size="sm">
        <div className="space-y-4 text-body text-[var(--text-secondary)]">
          <p>
            <strong className="text-[var(--text-primary)]">iPhone or iPad:</strong> in Safari, tap the Share button (the
            square with an arrow pointing up), then Add to Home Screen, then Add.
          </p>
          <p>
            <strong className="text-[var(--text-primary)]">Android:</strong> in Chrome, open the ⋮ menu, then tap Add to {/* design-ok: names Chrome's own button */}
            Home screen or Install app.
          </p>
        </div>
      </Modal>
    </>
  )
}
