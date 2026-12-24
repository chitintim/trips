/**
 * Listed payments of a frozen trip whose payer is held (owes only because of money not yet confirmed). They carry no button: nothing is asked and
 * nothing is chased. Everybody but the payer reads the line the freeze listed and what it waits for; the payer is asked to confirm, on their card.
 */
import { Card, Row } from '../../../../components/ui'
import { formatMoney } from '../../lib/formatMoney'
import { listedWaits, sentTo } from '../../lib/heldWords'
import { paymentSentence } from './paymentSentence'

export function WaitingListed({
  rows,
  viewerId,
  nameOf,
  settlements,
}: {
  rows: ReadonlyArray<{ id: string; from_user_id: string; to_user_id: string; amount: number | string; currency: string | null }>
  viewerId: string | undefined
  nameOf: (userId: string) => string
  settlements: Parameters<typeof sentTo>[0]
}) {
  const shown = rows.filter((r) => r.from_user_id !== viewerId)
  if (shown.length === 0) return null
  return (
    <Card noPadding>
      <ul className="divide-y divide-[var(--border-subtle)]">
        {shown.map((r) => {
          const words = paymentSentence(nameOf(r.from_user_id), nameOf(r.to_user_id), false, r.to_user_id === viewerId, false)
          return (
            <li key={r.id}>
              <Row title={`${words.who} ${words.does}`} trailing={formatMoney(Number(r.amount), r.currency ?? 'GBP')} meta={listedWaits(r.from_user_id, sentTo(settlements, r.from_user_id), viewerId, nameOf)} />
            </li>
          )
        })}
      </ul>
    </Card>
  )
}
