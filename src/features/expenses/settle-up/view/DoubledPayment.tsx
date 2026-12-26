import { Button } from '../../../../components/ui'
import { scrollBehaviour } from '../../lib/focus'

/** In place of everything that would ask for money, on a suggested payment the gate has on hold. `words`: `holdWords`. */
export function DoubledPayment({ words }: { words: string }) {
  const look = () => {
    const notice = document.getElementById('duplicate-payments')
    notice?.focus({ preventScroll: true })
    notice?.scrollIntoView({ block: 'center', behavior: scrollBehaviour() })
  }
  return (
    <div className="space-y-2">
      <p className="text-meta text-[var(--text-warn)]">{words}</p>
      <Button variant="quiet" onClick={look}>
        See the payments
      </Button>
    </div>
  )
}
