/** A finished trip that is not square: the three things left, in order. The one being waited on stands out; the card goes when all three are done. */
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Card } from '../../../../components/ui'

export interface ClosingCardProps {
  receiptsLeft: number
  /** The claim page of the first receipt with something nobody has claimed. */
  firstClaimCode: string | null
  frozen: boolean
  /** What step 2 offers: the organiser's button, or who to ask. */
  freeze: ReactNode
  paymentsDone: number
  paymentsTotal: number
}

export function ClosingCard({ receiptsLeft, firstClaimCode, frozen, freeze, paymentsDone, paymentsTotal }: ClosingCardProps) {
  const paid = paymentsDone >= paymentsTotal
  const current = receiptsLeft > 0 ? 1 : !frozen ? 2 : 3
  const step = (n: number, title: string, done: boolean, detail: ReactNode, extra?: ReactNode) => (
    <li aria-current={current === n ? 'step' : undefined} className="space-y-1 py-2">
      <p className={`break-words text-body ${current === n ? 'font-semibold text-[var(--text-primary)]' : 'text-[var(--text-secondary)]'}`}>
        {n} {title}
      </p>
      {(done || detail) && <p className="break-words text-meta text-[var(--text-muted)]">{done ? 'Done' : detail}</p>}
      {extra}
    </li>
  )
  return (
    <Card>
      <section aria-label="What's left to settle">
        <ol className="divide-y divide-[var(--border-subtle)]">
          {step(
            1,
            receiptsLeft === 0 ? 'Everybody has picked what they had' : 'Everybody picks what they had',
            receiptsLeft === 0,
            `${receiptsLeft} left`,
            receiptsLeft > 0 && firstClaimCode ? (
              <Link
                to={`/claim/${firstClaimCode}`} // copy-ok: a route
                className="inline-flex min-h-11 items-center text-body font-semibold text-[var(--text-action)]"
              >
                Open the first
              </Link>
            ) : undefined
          )}
          {/* The button under it says what freezing is for. */}
          {step(2, frozen ? 'Balances are frozen' : 'Freeze balances', frozen, null, frozen ? undefined : freeze)}
          {step(3, 'Payments', paid, `${paymentsDone} of ${paymentsTotal} done`)}
        </ol>
      </section>
    </Card>
  )
}
