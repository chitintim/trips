import { useNavigate } from 'react-router-dom'
import { Button, Card, Row, Section } from '../../../components/ui'
import { formatMoney } from '../../../lib/money/format'
import { deviceZone, formatInstantDay } from '../../../lib/time'
import { DEEP_LINKS } from '../../../lib/todos/copy'
import type { MoneyPosition } from '../lib/useMoneyPosition'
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
  if (!position || (position.view.square && !position.hasExpenses)) return null
  const { title, amount } = words(position)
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
export function SettleStatusCard({ trip, position, onNavigate, filled, waiting = false, nothingLeft = false }: SettleStatusCardProps & { filled: boolean; waiting?: boolean; nothingLeft?: boolean }) {
  const navigate = useNavigate()
  if (!position) return null
  const { title, amount } = words(position)
  const since = frozenOn(trip)
  const owe = position.kind === 'owe' && !position.view.square
  const notes = [position.view.square && nothingLeft && `Nothing here needs you any more.${tripWriteState(trip).readOnly ? '' : " We'll email you if that changes."}`, position.view.note, position.view.settleHint, since && `Balances are final since ${since}`, owe && waiting && 'You can pay once the organiser finalises balances'].filter(Boolean)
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
