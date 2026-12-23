import { useNavigate } from 'react-router-dom'
import { Button, Card, Row, Section } from '../../../components/ui'
import { formatMoney } from '../../../lib/money/format'
import { deviceZone, formatInstantDay } from '../../../lib/time'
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

const frozenOn = (trip: Trip) =>
  trip.settlement_snapshot != null && trip.settlement_snapshot_at ? formatInstantDay(trip.settlement_snapshot_at, deviceZone()) : null

/** "You owe" / "You're owed" with the amount apart from the words; any other position keeps Money's own sentence. */
function words({ view, kind, amount, currency }: MoneyPosition): { title: string; amount: string | null } {
  if (view.square) return { title: 'All square', amount: null }
  if (kind === 'owe') return { title: 'You owe', amount: formatMoney(amount, currency, { mode: 'exact' }) }
  if (kind === 'owed') return { title: "You're owed", amount: formatMoney(amount, currency, { mode: 'exact' }) }
  return { title: view.headline, amount: null }
}

/** During the trip: one row under "Money". */
export function MoneyNowSection({ trip, position, onNavigate }: SettleStatusCardProps) {
  const payees = usePayees(trip, position?.kind === 'owe' && !position.view.square ? position.amount : null)
  if (!position || (position.view.square && !position.hasExpenses)) return null
  const said = words(position)
  // What you owe is one sentence with who it goes to: "You owe £1,205.45 to Olivia".
  const owing = position.kind === 'owe' && !position.view.square && said.amount
  const title = owing ? `${said.title} ${said.amount}${payees.length === 1 ? ` to ${payees[0]}` : payees.length > 1 ? ` to ${payees.length} people` : ''}` : said.title
  const amount = owing ? null : said.amount
  const since = frozenOn(trip)
  const meta = [position.view.note, position.view.settleHint, since && `Balances frozen since ${since}`].filter(Boolean).join(' · ')
  return (
    <Section title="Money">
      <Card noPadding>
        <Row title={title} meta={meta || undefined} trailing={amount ?? undefined} onClick={() => onNavigate('money')} />
      </Card>
    </Section>
  )
}

/** A finished trip: what you owe or are owed, said once, at the top. Money you owe is in normal ink. */
export function SettleStatusCard({ trip, position, onNavigate, filled, waiting = false, nothingLeft = false, willEmail = false }: SettleStatusCardProps & { filled: boolean; waiting?: boolean; nothingLeft?: boolean; willEmail?: boolean }) {
  const navigate = useNavigate()
  if (!position) return null
  const { title, amount } = words(position)
  const since = frozenOn(trip)
  const owe = position.kind === 'owe' && !position.view.square
  const notes = [position.view.square && nothingLeft && `Nothing here needs you any more.${willEmail && !tripWriteState(trip).readOnly ? " We'll email you if that changes." : ''}`, position.view.note, position.view.settleHint, since && `Balances frozen since ${since}`, owe && waiting && 'Pay any time, or once the organiser freezes balances.'].filter(Boolean)
  return (
    <Card data-testid="settle-status-card">
      <div className="space-y-3">
        <div className="space-y-1">
          {amount ? (
            <>
              <p className="text-body text-[var(--text-primary)]">{title}</p>
              <p className="break-words text-title tabular-nums text-[var(--text-primary)]">{amount}</p>
            </>
          ) : (
            <p className="break-words text-heading text-[var(--text-primary)]">{title}</p>
          )}
          {notes.map((n) => (
            <p key={n as string} className="text-meta text-[var(--text-muted)]">
              {n}
            </p>
          ))}
        </div>
        {owe ? (
          <Button write fullWidth variant={filled ? 'primary' : 'secondary'} onClick={() => navigate({ search: DEEP_LINKS.settle() }, { replace: true })}>
            Settle up
          </Button>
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
