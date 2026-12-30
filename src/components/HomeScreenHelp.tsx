import { useState } from 'react'
import { Modal } from './ui/Modal'
import { Icon } from './ui/Icon'
import { Row } from './ui/Row'
import { useKeptExpenseCount } from '../features/expenses/lib/keptExpenses'
import { isInstalled, isIos } from '../lib/offline/phone'

/** A row in Profile that opens how-to steps when asked. Never opens on its own; hidden once the app is installed. */
export function HomeScreenHelp() {
  const [open, setOpen] = useState(false)
  // They are in this browser's storage, which a Home Screen app on an iPhone does not share.
  const kept = useKeptExpenseCount()
  if (isInstalled()) return null

  return (
    <>
      <Row leading={<Icon name="home" />} title="Add Trips to your Home Screen" aria-haspopup="dialog" onClick={() => setOpen(true)} />

      <Modal isOpen={open} onClose={() => setOpen(false)} title="Add Trips to your Home Screen" size="sm">
        <div className="space-y-4 text-body text-[var(--text-secondary)]">
          <p>
            <strong className="text-[var(--text-primary)]">iPhone or iPad:</strong> in Safari, tap the Share button (the
            square with an arrow pointing up), then Add to Home Screen, then Add. Sign in there and open your trip once with signal. What Safari has saved
            does not move across.
            {kept > 0 && isIos() && (
              <span className="mt-2 block font-semibold text-[var(--text-primary)]">
                {kept === 1
                  ? 'First, add the expense that is waiting on this phone. It does not move across.'
                  : 'First, add the expenses that are waiting on this phone. They do not move across.'}
              </span>
            )}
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
