import { Button } from '../../../../components/ui'
import { scrollBehaviour } from '../../lib/focus'

export const DOUBLED_ROW = "Two payments look the same, so hold off on this one until that's sorted out."

/** In place of everything that would ask for money, on a suggested payment that involves somebody with a payment recorded twice. */
export function DoubledPayment() {
  const look = () => {
    const notice = document.getElementById('duplicate-payments')
    notice?.focus({ preventScroll: true })
    notice?.scrollIntoView({ block: 'center', behavior: scrollBehaviour() })
  }
  return (
    <div className="space-y-2">
      <p className="text-meta text-[var(--text-warn)]">{DOUBLED_ROW}</p>
      <Button variant="quiet" onClick={look}>
        Look
      </Button>
    </div>
  )
}
