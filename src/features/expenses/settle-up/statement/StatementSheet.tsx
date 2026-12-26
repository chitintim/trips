import { useMemo, useState } from 'react'
import { Modal, Button, Skeleton } from '../../../../components/ui'
import { MetaText } from '../../../../components/ui/MetaText'
import { formatDate } from '../../../../lib/time'
import { useAuth } from '../../../../hooks/useAuth'
import { useExpenses } from '../../../../lib/queries/useExpenses'
import { useParticipants, useAllParticipants } from '../../../../lib/queries/useTrip'
import { useSettlements } from '../../../../lib/queries/useSettlements'
import { loadView } from '../../../../lib/queries/loadView'
import { ExpenseFetchErrorState } from '../../components/ExpenseFetchErrorState'
import { useCarriedBalances } from '../../../../lib/queries/useCarriedBalances'
import { formatMoneyMinor } from '../../lib/formatMoney'
import { downloadCsv } from '../../lib/csvExport'
import type { Trip } from '../../../../types'
import { buildStatement } from './buildStatement'
import { buildStatementCsv, conversionLine, statementStands, notCounted, statementFilename, statementRows } from './statementCsv'
import { SumRows } from '../../components/SumRows'
import { displayNames } from '../../claims/claimNames'
import { usePayGate } from '../../../../lib/queries/useHeld'
import { holdWords } from '../../../../lib/money/positionWords'
import { HELD_CONFIRM, HELD_DISPUTED, heldIsDisputed, paymentWaitingFor } from '../../lib/heldWords'

export interface StatementSheetProps {
  isOpen: boolean
  onClose: () => void
  trip: Trip
  forUserId: string
  forName: string
}

const dayOf = (iso: string) => iso.slice(0, 10)

export function StatementSheet({ isOpen, onClose, trip, forUserId, forName }: StatementSheetProps) {
  const { data: expensesData, isLoading: l1 } = useExpenses(trip.id)
  const { data: participants = [], isLoading: l2 } = useParticipants(trip.id)
  const { data: allParticipants = [], isLoading: l3 } = useAllParticipants(trip.id)
  const { data: settlements = [], isLoading: l4 } = useSettlements(trip.id)
  const carried = useCarriedBalances(trip.id)
  const { carryovers } = carried
  const isLoading = l1 || l2 || l3 || l4 || carried.pending

  // First names, told apart where two people on the trip share one.
  const names = useMemo(() => displayNames([...new Map([...allParticipants, ...participants].map((p) => [p.user_id, { id: p.user_id, fullName: p.user?.full_name }])).values()]), [allParticipants, participants])

  const statement = useMemo(() => {
    if (isLoading || !carried.known) return null
    return buildStatement({
      userId: forUserId,
      expenses: expensesData?.expenses ?? [],
      settlements,
      carryovers,
      participantIds: participants.map((p) => p.user_id),
      baseCurrency: trip.base_currency,
      nameOf: (id) => names.get(id)?.label ?? 'Someone',
      frozen: !!trip.settlement_snapshot,
    })
  }, [isLoading, carried.known, expensesData, settlements, carryovers, participants, names, forUserId, trip.base_currency, trip.settlement_snapshot])

  const c = trip.base_currency
  const money = (n: number) => formatMoneyMinor(n, c)
  const { user } = useAuth()
  const other = user?.id === forUserId ? null : (names.get(forUserId)?.label ?? forName)
  // somebody who owes only because of money not yet confirmed: the figure stands, and nothing is to be paid yet
  const gate = usePayGate(trip.id, forUserId)
  const ask = gate.kind === 'held' ? (gate.disputed ? HELD_DISPUTED : HELD_CONFIRM) : null
  const heldLine = ask && (other ? `${paymentWaitingFor(other, heldIsDisputed(settlements, forUserId))}.` : ask)
  const stands = statement && statementStands(statement, other)
  // on hold: whose payments are being looked at, under the figure
  const holdLine = gate.kind === 'onHold' ? holdWords(gate.hold, forUserId, user?.id, (id) => names.get(id)?.label ?? 'Someone') : null
  const under = heldLine || holdLine || stands?.line
  /** "You paid Olivia" / "Priya paid Olivia"; received the other way round. */
  const paidLine = (direction: 'sent' | 'received', name: string) =>
    direction === 'sent' ? `${other ?? 'You'} paid ${name}` : `${name} paid ${other ?? 'you'}`
  const sentLine = (direction: 'sent' | 'received', name: string) =>
    direction === 'sent' ? `${other ? `${other} says they` : 'You'} sent ${name}` : `${name} says they sent ${other ?? 'you'}`

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={`Statement for ${forName}`} size="lg">
      {loadView(carried.query) === 'failed' ? (
        <ExpenseFetchErrorState label="this statement" onRetry={() => void carried.query.refetch()} />
      ) : !statement ? (
        <Skeleton variant="list" lines={4} />
      ) : (
        <div className="space-y-6">
          <div className="space-y-1">
            <p className="text-meta text-[var(--text-muted)]">Where {other ? `${other} stands` : 'you stand'}</p>
            <p data-testid="statement-net" className="text-heading tabular-nums text-[var(--text-primary)]">{stands!.headline}</p>
            {under && <p className={`${under.length >= 120 ? 'text-body' : 'text-meta'} text-[var(--text-muted)]`}>{under}</p>}
          </div>

          <section aria-labelledby="stmt-expenses">
            <h3 id="stmt-expenses" className="text-heading text-[var(--text-primary)]">Expenses</h3>
            {statement.expenses.length === 0 ? (
              <p className="text-body text-[var(--text-muted)]">No expenses yet.</p>
            ) : (
              <ul className="divide-y divide-[var(--border-subtle)]">
                {statement.expenses.map((e) => (
                  <li key={e.expenseId} className="flex items-baseline justify-between gap-3 py-2 text-body">
                    <span className="min-w-0 flex-1">
                      <span className="block break-words text-[var(--text-primary)]">{e.description}</span>
                      <span className="block break-words text-meta text-[var(--text-muted)]">
                        <MetaText parts={[formatDate(e.date), `paid by ${e.paidByName}`]} />
                      </span>
                      {e.converted && <span className="block break-words text-meta text-[var(--text-muted)]">{conversionLine(e, c)}</span>}
                    </span>
                    <span className="shrink-0 text-right tabular-nums">
                      {e.paidMinor > 0 && <span className="block text-[var(--text-secondary)]">Paid {money(e.paidMinor)}</span>}
                      <span className="block text-[var(--text-primary)]">Share {money(e.shareMinor)}</span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {statement.missingRate.length > 0 && (
              <p className="mt-2 text-meta text-[var(--text-warn)]">
                Left out until it has an exchange rate: {statement.missingRate.map((e) => e.description).join(', ')}.
              </p>
            )}
          </section>

          <section aria-labelledby="stmt-payments">
            <h3 id="stmt-payments" className="text-heading text-[var(--text-primary)]">Payments</h3>
            {statement.payments.length === 0 ? (
              <p className="text-body text-[var(--text-muted)]">{statement.waitingForConfirmation.length > 0 ? 'No confirmed payments yet.' : 'No payments yet.'}</p>
            ) : (
              <ul className="divide-y divide-[var(--border-subtle)]">
                {statement.payments.map((p) => (
                  <li key={`${p.id}:${p.direction}`} className="flex items-baseline justify-between gap-3 py-2 text-body">
                    <span className="min-w-0 flex-1 break-words text-[var(--text-primary)]">
                      <MetaText
                        parts={[
                          `${p.kind === 'carryover' ? (p.moved ? 'Now on another trip: ' : 'From another trip: ') : ''}${paidLine(p.direction, p.otherName)}`,
                          p.date && <span className="text-meta text-[var(--text-muted)]">{formatDate(dayOf(p.date))}</span>,
                        ]}
                      />
                    </span>
                    <span className="shrink-0 tabular-nums">{money(p.amountMinor)}</span>
                  </li>
                ))}
              </ul>
            )}
            {statement.waitingForConfirmation.length > 0 && (
              <div className="mt-2">
                <p className="text-meta font-medium text-[var(--text-secondary)]">Not confirmed yet, and already in the total</p>
                <ul>
                  {statement.waitingForConfirmation.map((p) => (
                    <li key={p.id} className="flex justify-between gap-3 py-1 text-body text-[var(--text-muted)]">
                      <span className="min-w-0 break-words">
                        {sentLine(p.direction, p.otherName)}
                        {!p.counted && ` (${notCounted(p, c)})`}
                        {p.date && <span className="block text-meta">{formatDate(dayOf(p.date))}</span>}
                      </span>
                      <span className="shrink-0 tabular-nums">{formatMoneyMinor(p.amountMinor, p.currency)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>

          <section aria-labelledby="stmt-totals">
            <h3 id="stmt-totals" className="text-heading text-[var(--text-primary)]">Adding it up</h3>
            <SumRows rows={statementRows(statement, other)} />
          </section>

          <Button
            variant="primary"
            size="md"
            fullWidth
            onClick={() => downloadCsv(statementFilename(trip.name, forName), buildStatementCsv(statement, { tripName: trip.name, personName: forName, other, heldLine: heldLine || holdLine }))}
          >
            Download statement (CSV)
          </Button>
        </div>
      )}
    </Modal>
  )
}

/** A "Statement" button that opens the sheet for one person (default: shown by the caller for the signed-in person). */
export function StatementButton({ trip, userId, label = 'Statement' }: { trip: Trip; userId: string; label?: string }) {
  const [open, setOpen] = useState(false)
  const { user } = useAuth()
  const { data: all = [] } = useAllParticipants(trip.id)
  const name = all.find((p) => p.user_id === userId)?.user?.full_name ?? (user?.id === userId ? 'you' : 'this person')
  return (
    <>
      <Button variant="secondary" size="md" onClick={() => setOpen(true)}>
        {label}
      </Button>
      <StatementSheet isOpen={open} onClose={() => setOpen(false)} trip={trip} forUserId={userId} forName={name} />
    </>
  )
}
