import { useMemo, useState } from 'react'
import { Modal, Button, Skeleton } from '../../../../components/ui'
import { formatDate } from '../../../../lib/time'
import { useAuth } from '../../../../hooks/useAuth'
import { useExpenses } from '../../../../lib/queries/useExpenses'
import { useParticipants, useAllParticipants } from '../../../../lib/queries/useTrip'
import { useSettlements, useSettlementCarryovers } from '../../../../lib/queries/useSettlements'
import { formatMoneyMinor } from '../../lib/formatMoney'
import { downloadCsv } from '../../lib/csvExport'
import type { Trip } from '../../../../types'
import { buildStatement } from './buildStatement'
import { buildStatementCsv, conversionLine, notCounted, statementFilename } from './statementCsv'

export interface StatementSheetProps {
  isOpen: boolean
  onClose: () => void
  trip: Trip
  forUserId: string
  forName: string
}

/** "You are owed £X" / "You owe £X" / "All square"; somebody else's statement names them instead of saying "you". */
function netWords(netMinor: number, currency: string, other: string | null): string {
  if (netMinor === 0) return 'All square'
  const amount = formatMoneyMinor(Math.abs(netMinor), currency)
  if (netMinor > 0) return `${other ? `${other} is` : 'You are'} owed ${amount}`
  return `${other ? `${other} owes` : 'You owe'} ${amount}`
}

const dayOf = (iso: string) => iso.slice(0, 10)

export function StatementSheet({ isOpen, onClose, trip, forUserId, forName }: StatementSheetProps) {
  const { data: expensesData, isLoading: l1 } = useExpenses(trip.id)
  const { data: participants = [], isLoading: l2 } = useParticipants(trip.id)
  const { data: allParticipants = [], isLoading: l3 } = useAllParticipants(trip.id)
  const { data: settlements = [], isLoading: l4 } = useSettlements(trip.id)
  const { data: carryovers = [] } = useSettlementCarryovers(trip.id)
  const isLoading = l1 || l2 || l3 || l4

  const statement = useMemo(() => {
    if (isLoading) return null
    const nameById = new Map<string, string>()
    for (const p of [...allParticipants, ...participants]) nameById.set(p.user_id, p.user?.full_name || 'Someone')
    return buildStatement({
      userId: forUserId,
      expenses: expensesData?.expenses ?? [],
      settlements,
      carryovers,
      participantIds: participants.map((p) => p.user_id),
      baseCurrency: trip.base_currency,
      nameOf: (id) => nameById.get(id) ?? 'Someone',
      frozen: !!trip.settlement_snapshot,
    })
  }, [isLoading, expensesData, settlements, carryovers, participants, allParticipants, forUserId, trip.base_currency, trip.settlement_snapshot])

  const c = trip.base_currency
  const money = (n: number) => formatMoneyMinor(n, c)
  const { user } = useAuth()
  const other = user?.id === forUserId ? null : forName

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={`Statement for ${forName}`} size="lg">
      {!statement ? (
        <Skeleton variant="list" lines={4} />
      ) : (
        <div className="space-y-6">
          <div className="space-y-1">
            <p className="text-meta text-[var(--text-muted)]">Where {other ? `${other} stands` : 'you stand'}</p>
            <p data-testid="statement-net" className="text-heading tabular-nums text-[var(--text-primary)]">{netWords(statement.headlineNetMinor, c, other)}</p>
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
                      <span className="block break-words text-meta text-[var(--text-muted)]">{formatDate(e.date)} · paid by {e.paidByName}</span>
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
              <p className="text-body text-[var(--text-muted)]">No received payments yet.</p>
            ) : (
              <ul className="divide-y divide-[var(--border-subtle)]">
                {statement.payments.map((p) => (
                  <li key={`${p.id}:${p.direction}`} className="flex items-baseline justify-between gap-3 py-2 text-body">
                    <span className="min-w-0 flex-1 break-words text-[var(--text-primary)]">
                      {p.kind === 'carryover' ? (p.moved ? 'Moved to another trip: ' : 'Carried over: ') : ''}
                      {p.direction === 'sent' ? `Paid ${p.otherName}` : `${p.otherName} paid you`}
                      {p.date && <span className="text-meta text-[var(--text-muted)]"> · {formatDate(dayOf(p.date))}</span>}
                    </span>
                    <span className="shrink-0 tabular-nums">{money(p.amountMinor)}</span>
                  </li>
                ))}
              </ul>
            )}
            {statement.waitingForConfirmation.length > 0 && (
              <div className="mt-2">
                <p className="text-meta font-medium text-[var(--text-secondary)]">Waiting to be confirmed (counted above)</p>
                <ul>
                  {statement.waitingForConfirmation.map((p) => (
                    <li key={p.id} className="flex justify-between gap-3 py-1 text-body text-[var(--text-muted)]">
                      <span className="min-w-0 break-words">
                        {p.direction === 'sent' ? `Paid ${p.otherName}` : `${p.otherName} paid you`}
                        {!p.counted && ` (${notCounted(p, c)})`}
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
            <dl className="space-y-1 text-body">
              {[
                ['Paid for the group', statement.totalPaidMinor, 'plus'],
                ['Your share of expenses', statement.totalShareMinor, 'minus'],
                ['Payments made', statement.paymentsSentMinor, 'plus'],
                ['Payments received', statement.paymentsReceivedMinor, 'minus'],
                ['Sent, waiting to be confirmed', statement.sentWaitingMinor, 'plus'],
                ['Sent to you, waiting for you to confirm', statement.receivedWaitingMinor, 'minus'],
              ].map(([label, v, sign]) => (
                <div key={label as string} className="flex justify-between gap-3 text-[var(--text-secondary)]">
                  <dt>
                    <span className="sr-only">{sign} </span>
                    {label}
                  </dt>
                  <dd className="text-right tabular-nums">{money(v as number)}</dd>
                </div>
              ))}
              <div className="flex justify-between gap-3 border-t border-[var(--border-subtle)] pt-1 font-semibold text-[var(--text-primary)]">
                <dt>Net</dt>
                <dd className="text-right tabular-nums">{netWords(statement.headlineNetMinor, c, other)}</dd>
              </div>
            </dl>
          </section>

          <Button
            variant="primary"
            size="md"
            fullWidth
            onClick={() => downloadCsv(statementFilename(trip.name, forName), buildStatementCsv(statement, { tripName: trip.name, personName: forName }))}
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
