/** The suggested payments while balances are not frozen: sentences, with my pay buttons under the ones I would make. */
import { Row, UserAvatar } from '../../../../components/ui'
import { toMinorUnits } from '../../../../lib/money/minorUnits'
import { formatMoney } from '../../lib/formatMoney'
import type { computeRemainingSuggestions } from '../settleUpLogic'
import type { PaymentContext } from './PaymentCard'
import { paymentSentence } from './paymentSentence'

export function SuggestedRows({ suggested, context: c }: { suggested: ReturnType<typeof computeRemainingSuggestions>; context: PaymentContext }) {
  // My own payments first: they are what I can act on.
  const ordered = [...suggested].sort((a, b) => Number(b.from === c.viewerId) - Number(a.from === c.viewerId) || Number(b.to === c.viewerId) - Number(a.to === c.viewerId))
  return (
    <>
      {ordered.map((t) => {
        const fromMe = t.from === c.viewerId
        const person = fromMe ? { id: t.to, name: t.toName } : { id: t.from, name: t.fromName }
        const words = paymentSentence(t.fromName, t.toName, fromMe, t.to === c.viewerId, false)
        return (
          <div key={`${t.from}:${t.to}`}>
            <Row leading={<UserAvatar avatarData={c.avatarOf(person.id)} size="sm" alt={person.name} />} title={words.who} meta={words.does} trailing={formatMoney(t.amount, c.baseCurrency)} />
            {fromMe && <div className="px-4 pb-3 empty:hidden">{c.payPanel(t.to, toMinorUnits(t.amount, c.baseCurrency), c.baseCurrency, null, true)}</div>}
          </div>
        )
      })}
    </>
  )
}
