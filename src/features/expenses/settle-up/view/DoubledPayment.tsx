import { Button } from '../../../../components/ui'
import { scrollBehaviour } from '../../lib/focus'
import { doubledRow } from '../../../../lib/money/lookAlikeLead'

/** In place of everything that would ask for money, on a suggested payment that involves somebody with a payment recorded twice. */
export function DoubledPayment({ count }: { count: number }) {
  const look = () => {
    const notice = document.getElementById('duplicate-payments')
    notice?.focus({ preventScroll: true })
    notice?.scrollIntoView({ block: 'center', behavior: scrollBehaviour() })
  }
  return (
    <div className="space-y-2">
      <p className="text-meta text-[var(--text-warn)]">{doubledRow(count)}</p>
      <Button variant="quiet" onClick={look}>
        See the payments
      </Button>
    </div>
  )
}
