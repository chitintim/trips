import { useNavigate } from 'react-router-dom'
import { Button, Card, Row, Section, Skeleton } from '../../../components/ui'
import { useMoneyRead } from '../../../lib/queries/useHeld'
import { PayButton } from '../../expenses/settle-up/pay/PayButton'
import { payNowNote } from '../../expenses/lib/askWords'
import { MoneyUnread } from '../../expenses/components/MoneyUnread'
import { formatMoney } from '../../../lib/money/format'
import { DEEP_LINKS } from '../../../lib/todos/copy'
import type { MoneyPosition } from '../lib/useMoneyPosition'
import { usePayees } from '../lib/usePayees'
import type { Trip } from '../../../types'
import { tripWriteState } from '../../trip-lifecycle/lib/tripWritable'

export interface SettleStatusCardProps {
  trip: Trip
  /** From useMoneyPosition. */
  position: MoneyPosition | null
  onNavigate: (spaceId: string) => void
}

const frozen = (trip: Trip) => trip.settlement_snapshot != null

/** The amount is always in the title, and what is owed names who it goes to: "You owe £1,205.45 to Olivia". Any other position keeps Money's words. */
function title({ view, kind, amount, currency }: MoneyPosition, payees: string[]): string {
  if (view.square) return 'All square'
  if (view.held) return view.headline
  const figure = formatMoney(amount, currency, { mode: 'exact' })
  if (kind === 'owe') return `You owe ${figure}${payees.length === 1 ? ` to ${payees[0]}` : payees.length > 1 ? ` to ${payees.length} people` : ''}`
  if (kind === 'owed') return `You're owed ${figure}`
  return view.headline
}

/** Under the title: the why line, what there is to check, and that the figures are final. */
const underTitle = (trip: Trip, position: MoneyPosition): string[] =>
  [position.why, position.view.check, position.view.unlisted, position.view.held?.ask, position.hold, position.toConfirm && !position.view.check && 'Check it in Money.', frozen(trip) && 'Balances are frozen.'].filter(Boolean) as string[]

const usePaidTo = (trip: Trip, position: MoneyPosition | null) => usePayees(trip, position?.kind === 'owe' && !position.view.square ? position.amount : null)

const waitingCard = (
  <Card>
    <Skeleton variant="text" lines={2} />
  </Card>
)

/** During the trip: one row under "Money". */
export function MoneyNowSection({ trip, position, onNavigate }: SettleStatusCardProps) {
  const payees = usePaidTo(trip, position)
  const read = useMoneyRead(trip.id)
  if (!read.known) {
    return <Section title="Money">{read.pending ? waitingCard : <Card><MoneyUnread carriedFailed={read.carriedFailed} onRetry={read.retry} /></Card>}</Section>
  }
  if (!position || (position.view.square && !position.hasExpenses)) return null
  // Each sentence is a line of its own: run together they make one long paragraph of small text.
  const lines = underTitle(trip, position)
  const meta = lines.length === 0 ? undefined : lines.map((line, i) => <span key={line} className={`block ${line.length >= 120 ? 'text-body' : ''}`}>{i > 0 ? ' ' : ''}{line}</span>)
  return (
    <Section title="Money">
      <Card noPadding>
        <Row title={title(position, payees)} meta={meta} onClick={() => onNavigate('money')} />
      </Card>
    </Section>
  )
}

/** A finished trip: what you owe or are owed, said once, at the top. Money you owe is in normal ink. */
export function SettleStatusCard({ trip, position, onNavigate, filled, waiting = false, nothingLeft = false, willEmail = false }: SettleStatusCardProps & { filled: boolean; waiting?: boolean; nothingLeft?: boolean; willEmail?: boolean }) {
  const navigate = useNavigate()
  const payees = usePaidTo(trip, position)
  const read = useMoneyRead(trip.id)
  if (!read.known) return read.pending ? waitingCard : <Card><MoneyUnread carriedFailed={read.carriedFailed} onRetry={read.retry} /></Card>
  if (!position) return null
  // The way to pay is offered only on the gate's "yes": not while they are held or on hold.
  const permit = position.kind === 'owe' && !position.view.square && position.gate.kind === 'pay' ? position.gate : null
  const notes = [
    position.view.square && nothingLeft && `Nothing here needs you any more.${willEmail && !tripWriteState(trip).readOnly ? " We'll email you if that changes." : ''}`,
    ...underTitle(trip, position),
    permit && waiting && !position.view.check && payNowNote(permit),
  ].filter(Boolean) as string[]
  return (
    <Card data-testid="settle-status-card">
      <div className="space-y-3">
        <div className="space-y-1">
          <p className="break-words text-heading tabular-nums text-[var(--text-primary)]">{title(position, payees)}</p>
          {notes.map((n) => (
            <p key={n} className={`${n.length >= 120 ? 'text-body' : 'text-meta'} text-[var(--text-muted)]`}>
              {n}
            </p>
          ))}
        </div>
        {permit ? (
          <PayButton permit={permit} write fullWidth variant={filled ? 'primary' : 'secondary'} onClick={() => navigate({ search: DEEP_LINKS.settle() }, { replace: true })}>
            Settle up
          </PayButton>
        ) : (
          !position.view.square && (
            <Button fullWidth variant="secondary" onClick={() => onNavigate('money')}>
              Open Money
            </Button>
          )
        )}
      </div>
    </Card>
  )
}
