import { useMemo, useState } from 'react'
import { Modal, Button, Skeleton } from '../../../../components/ui'
import { useAuth } from '../../../../hooks/useAuth'
import { useExpenses } from '../../../../lib/queries/useExpenses'
import { useParticipants, useAllParticipants } from '../../../../lib/queries/useTrip'
import { useSettlements, useSettlementCarryovers } from '../../../../lib/queries/useSettlements'
import { formatMoneyMinor } from '../../lib/formatMoney'
import { downloadCsv } from '../../lib/csvExport'
import type { Trip } from '../../../../types'
import { buildStatement } from './buildStatement'
import { buildStatementCsv, statementFilename } from './statementCsv'

export interface StatementSheetProps {
  isOpen: boolean
  onClose: () => void
  trip: Trip
  forUserId: string
  forName: string
}

/** "You are owed £X" / "You owe £X" / "All square". */
function netWords(netMinor: number, currency: string): string {
  if (netMinor === 0) return 'All square'
  return netMinor > 0 ? `You are owed ${formatMoneyMinor(netMinor, currency)}` : `You owe ${formatMoneyMinor(-netMinor, currency)}`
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
    for (const p of [...allParticipants, ...participants]) nameById.set(p.user_id, p.user?.full_name || p.user?.email || 'Someone')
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

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={`Statement for ${forName}`} size="lg">
      {!statement ? (
        <Skeleton className="h-40 w-full" />
      ) : (
        <div className="space-y-5">
          <div className="rounded-[var(--radius-md)] bg-[var(--surface-sunken)] p-3">
            <p className="text-xs text-[var(--text-muted)]">Where {forName} stands</p>
            <p className="text-lg font-semibold tabular-nums text-[var(--text-primary)]">{netWords(statement.headlineNetMinor, c)}</p>
          </div>

          <section aria-labelledby="stmt-expenses">
            <h3 id="stmt-expenses" className="mb-1 text-sm font-semibold text-[var(--text-primary)]">Expenses</h3>
            {statement.expenses.length === 0 ? (
              <p className="text-sm text-[var(--text-muted)]">No expenses yet.</p>
            ) : (
              <ul className="divide-y divide-[var(--border-subtle)]">
                {statement.expenses.map((e) => (
                  <li key={e.expenseId} className="flex items-baseline justify-between gap-3 py-1.5 text-sm">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[var(--text-primary)]">{e.description}</span>
                      <span className="block text-xs text-[var(--text-muted)]">{e.date} · paid by {e.paidByName}</span>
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
              <p className="mt-2 text-xs text-warning-600">
                Left out until it has an exchange rate: {statement.missingRate.map((e) => e.description).join(', ')}.
              </p>
            )}
          </section>

          <section aria-labelledby="stmt-payments">
            <h3 id="stmt-payments" className="mb-1 text-sm font-semibold text-[var(--text-primary)]">Payments</h3>
            {statement.payments.length === 0 ? (
              <p className="text-sm text-[var(--text-muted)]">No confirmed payments yet.</p>
            ) : (
              <ul className="divide-y divide-[var(--border-subtle)]">
                {statement.payments.map((p) => (
                  <li key={`${p.id}:${p.direction}`} className="flex items-baseline justify-between gap-3 py-1.5 text-sm">
                    <span className="min-w-0 flex-1 truncate text-[var(--text-primary)]">
                      {p.kind === 'carryover' ? 'Carried over: ' : ''}
                      {p.direction === 'sent' ? `Paid ${p.otherName}` : `${p.otherName} paid you`}
                      {p.date && <span className="text-xs text-[var(--text-muted)]"> · {dayOf(p.date)}</span>}
                    </span>
                    <span className="shrink-0 tabular-nums">{money(p.amountMinor)}</span>
                  </li>
                ))}
              </ul>
            )}
            {statement.waitingForConfirmation.length > 0 && (
              <div className="mt-2">
                <p className="text-xs font-medium text-[var(--text-secondary)]">Waiting for confirmation (not counted yet)</p>
                <ul>
                  {statement.waitingForConfirmation.map((p) => (
                    <li key={p.id} className="flex justify-between gap-3 py-1 text-sm text-[var(--text-muted)]">
                      <span className="truncate">{p.direction === 'sent' ? `Paid ${p.otherName}` : `${p.otherName} paid you`}</span>
                      <span className="shrink-0 tabular-nums">{formatMoneyMinor(p.amountMinor, p.currency)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>

          <section aria-labelledby="stmt-totals">
            <h3 id="stmt-totals" className="mb-1 text-sm font-semibold text-[var(--text-primary)]">Adding it up</h3>
            <dl className="space-y-1 text-sm">
              {[
                ['Paid for the group', statement.totalPaidMinor],
                ['Your share of expenses', statement.totalShareMinor],
                ['Payments made', statement.paymentsSentMinor],
                ['Payments received', statement.paymentsReceivedMinor],
              ].map(([label, v]) => (
                <div key={label as string} className="flex justify-between gap-3 text-[var(--text-secondary)]">
                  <dt>{label}</dt>
                  <dd className="tabular-nums">{money(v as number)}</dd>
                </div>
              ))}
              <div className="flex justify-between gap-3 border-t border-[var(--border-subtle)] pt-1 font-semibold text-[var(--text-primary)]">
                <dt>Net</dt>
                <dd className="tabular-nums">{netWords(statement.netMinor, c)}</dd>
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
