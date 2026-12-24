/** The suggested payments while balances are not frozen: sentences, with what I can do about each one under it. */
import { Button, Row, UserAvatar } from '../../../../components/ui'
import { toMinorUnits } from '../../../../lib/money/minorUnits'
import { formatMoney } from '../../lib/formatMoney'
import type { computeRemainingSuggestions } from '../settleUpLogic'
import { MOVED_ROW, type PaymentContext } from './PaymentCard'
import { paymentSentence } from './paymentSentence'
import { DoubledPayment } from './DoubledPayment'
import { NeedsSignal } from './NeedsSignal'

type Suggestion = ReturnType<typeof computeRemainingSuggestions>[number]

export interface SuggestedRowsProps {
  suggested: Suggestion[]
  context: PaymentContext
  /** "I've paid this" under each of mine; null while it is not offered (archived). */
  onPaid?: ((t: Suggestion) => void) | null
  /** "I've paid this" on the first row that offers it is the screen's one filled button. */
  filled?: boolean
  /** "Send a reminder" under each one owed to me. */
  onRemind?: (t: Suggestion) => void
}

/** My own payments first (they are what I can act on), then those owed to me. */
const mineFirst = (suggested: Suggestion[], viewerId: string | undefined) =>
  [...suggested].sort((a, b) => Number(b.from === viewerId) - Number(a.from === viewerId) || Number(b.to === viewerId) - Number(a.to === viewerId) || b.amount - a.amount)

export function SuggestedRows({ suggested, context: c, onPaid, filled, onRemind }: SuggestedRowsProps) {
  const ordered = mineFirst(suggested, c.viewerId)
  const firstToPay = ordered.find((t) => t.from === c.viewerId && !c.isDoubled(t.from, t.to) && !c.hasMoved(t.from))
  return (
    <>
      {ordered.map((t) => {
        const fromMe = t.from === c.viewerId
        const toMe = t.to === c.viewerId
        const person = fromMe ? { id: t.to, name: t.toName } : { id: t.from, name: t.fromName }
        const words = paymentSentence(t.fromName, t.toName, fromMe, toMe, false)
        const doubled = c.isDoubled(t.from, t.to)
        const moved = c.hasMoved(t.from)
        const held = doubled || moved
        return (
          <div key={`${t.from}:${t.to}`}>
            <Row leading={<UserAvatar avatarData={c.avatarOf(person.id)} size="sm" alt="" />} title={words.who} meta={words.does} trailing={formatMoney(t.amount, c.baseCurrency)} />
            {doubled && (
              <div className="px-4 pb-3">
                <DoubledPayment />
              </div>
            )}
            {moved && <p className="px-4 pb-3 text-meta text-[var(--text-warn)]">{MOVED_ROW}</p>}
            {fromMe && !held && (
              <div className="space-y-2 px-4 pb-3 empty:hidden">
                {c.payPanel(t.to, toMinorUnits(t.amount, c.baseCurrency), c.baseCurrency, null, true)}
                {onPaid && (
                  <Button write fullWidth variant={filled && t === firstToPay ? 'primary' : 'secondary'} onClick={() => onPaid(t)}>
                    I&apos;ve paid this
                  </Button>
                )}
                {onPaid && <NeedsSignal />}
              </div>
            )}
            {toMe && !held && onRemind && (
              <div className="px-4 pb-3">
                <Button variant="quiet" onClick={() => onRemind(t)}>
                  Send a reminder
                </Button>
              </div>
            )}
          </div>
        )
      })}
    </>
  )
}
