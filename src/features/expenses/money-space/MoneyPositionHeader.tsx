import { formatDateShort } from '../../../lib/time'
import { useMemo, useState } from 'react'
import { Banner, Button, Card, Icon, Modal, Row, UserAvatar } from '../../../components/ui'
import { formatMoneyMinor } from '../lib/formatMoney'
import { withMoneyParticipants } from '../lib/balances'
import { explainMoneyPosition } from '../../../lib/cost/moneyEquation'
import { buildMoneyPositionView, visiblePairRows } from './moneyPositionView'
import { computeMoneyPosition, computePairwiseLedger, mergeSettlementsWithUsableCarryovers } from './moneyPosition'
import type { PairwiseLedgerEntry } from './moneyPosition'
import type { ExpenseWithDetails } from '../../../lib/queries/useExpenses'
import type { Settlement, SettlementCarryover } from '../../../lib/queries/useSettlements'
import type { ParticipantWithUser } from '../../../lib/queries/useTrip'

export interface MoneyPositionHeaderProps {
  expenses: ExpenseWithDetails[]
  settlements: Settlement[]
  /** Already-folded cross-trip carryovers for this trip (as fold target) -- folded into the SAME balance math settlements use, so this header agrees with Settle Up. */
  carryovers?: SettlementCarryover[]
  participants: ParticipantWithUser[]
  /** Active + removed participants, used only to NAME people who left but are still in the money. */
  allParticipants?: ParticipantWithUser[]
  currentUserId: string | undefined
  baseCurrency: string
  /** trips.settlement_snapshot is set: balances are frozen and the pay to-dos come from the suggested rows. The headline then never contradicts them. */
  frozen?: boolean
  /** False while expenses, settlements or the trip are still (re)loading: the "balances changed" claim is not made from half-refreshed data. */
  inputsSettled?: boolean
  /** Settle-up STATE card affordance (plan §4 #4) — only meaningful when there's actually something to settle. */
  onSettleUp: () => void
  /** "Record a payment" (any time, no freeze needed): opens the record sheet. Without it the button falls back to opening Settle up; null = no button (the database would refuse it). */
  onRecordPayment?: (() => void) | null
  /** The "recorded twice" hint: open Settle up scrolled to the duplicate-payments notice. */
  onSeeDuplicates?: () => void
  /** "See what's in it": pushes My Spending as a screen. */
  onSeeMyBreakdown: () => void
  /** A payment is waiting to be confirmed above: "Settle up" steps back to outlined. */
  settleIsSecondary?: boolean
  /** The trip is over (and not frozen): the line under the amount says to settle up. */
  tripOver?: boolean
}

/** Short human date for a ledger entry line ("1 Jul"). */
function ledgerDateLabel(date: string): string {
  if (!date) return ''
  return formatDateShort(date)
}

/** What a non-expense ledger entry IS, viewer-relative: sign already encodes direction (+ = the current user paid / is owed more). */
function ledgerEntryLabel(entry: PairwiseLedgerEntry, counterpartyName: string): string {
  if (entry.kind === 'carryover') return 'Carried over from another trip'
  return entry.amountMinor >= 0 ? `You paid ${counterpartyName}` : `${counterpartyName} paid you`
}

/**
 * The top of Money: what you owe (plain ink) or are owed (green), one line under it and "Settle up", then "How this adds up"
 * (the sum, the per-person list, each person's ledger, and "See what's in it") and "Record a payment". Built on the same
 * balance maths as every other money surface.
 */
export function MoneyPositionHeader({
  expenses,
  settlements,
  carryovers = [],
  participants,
  allParticipants = [],
  currentUserId,
  baseCurrency,
  frozen = false,
  inputsSettled = true,
  onSettleUp,
  onRecordPayment,
  onSeeDuplicates,
  onSeeMyBreakdown,
  settleIsSecondary = false,
  tripOver = false,
}: MoneyPositionHeaderProps) {
  const [sumOpen, setSumOpen] = useState(false)
  const [expandedPersonId, setExpandedPersonId] = useState<string | null>(null)
  const position = computeMoneyPosition(
    expenses,
    settlements,
    participants.map((p) => p.user_id),
    currentUserId,
    baseCurrency,
    carryovers
  )
  const byUserId = new Map([...allParticipants, ...participants].map((p) => [p.user_id, p]))
  // The headline and the "how it adds up" rows: same ledger maths as Settle up
  // (explainMoneyPosition wraps computeBalances), plus payments by status.
  const view = useMemo(() => {
    if (!currentUserId) return null
    const names: Record<string, string> = {}
    for (const p of [...allParticipants, ...participants]) names[p.user_id] = p.user?.full_name || p.user?.email || 'someone'
    return buildMoneyPositionView(
      explainMoneyPosition({
        expenses,
        settlements,
        participantUserIds: participants.map((p) => p.user_id),
        currentUserId,
        baseCurrency,
        carryovers,
        frozen,
        inputsSettled,
        names,
      })
    )
  }, [expenses, settlements, carryovers, participants, allParticipants, currentUserId, baseCurrency, frozen, inputsSettled])

  // Frozen and square: the pair figures are routing and old rounding, not debts, so none are listed (see visiblePairRows).
  const perPerson = visiblePairRows(position.perPerson, { frozen, square: !!view?.square, toleranceMinor: 0 })

  // Same merged real-settlements + usable-carryovers list computeMoneyPosition
  // fed computePairwiseBreakdown -- the per-pair ledger must read the same
  // rows or its lines wouldn't sum to the net shown on the row above.
  const settlementsWithCarryovers = useMemo(
    () =>
      mergeSettlementsWithUsableCarryovers(
        settlements,
        carryovers,
        baseCurrency,
        withMoneyParticipants(participants.map((p) => p.user_id), expenses, settlements, baseCurrency, carryovers)
      ),
    [expenses, settlements, carryovers, baseCurrency, participants]
  )

  const square = view?.square ?? position.kind === 'settled'
  // "You owe £1,205.45" reads as two lines: the words, then the figure. Longer headlines stay one sentence.
  const parts = view && !square ? /^(You owe|You're owed) (.+)$/.exec(view.headline) : null
  const rowAmount = (key: string) => view?.rows.find((r) => r.key === key)?.amount
  const sumMeta = rowAmount('paid') && rowAmount('share') ? `You paid ${rowAmount('paid')}, your share is ${rowAmount('share')}` : undefined
  // Nothing was ever recorded and there is nobody to pay: no rows about paying.
  const alone = expenses.length + settlements.length + carryovers.length === 0 && !participants.some((p) => p.user_id !== currentUserId)
  // Settle up (statement, past payments, export) is always one tap away: a row wherever the filled button is not.
  const openRow = !alone && (square || onRecordPayment === null)
  const line = frozen ? (
    <>
      <span className="text-[var(--text-primary)]">Balances are frozen.</span> <span className="text-[var(--text-muted)]">Expenses can’t be added or changed while people settle up.</span>
    </>
  ) : square
      ? expenses.length > 0 ? 'Nobody owes you, and you owe nothing.' : 'Nothing to settle yet.'
      : tripOver
        ? 'The trip is over. Settle up while everyone remembers.'
        : parts?.[1] === 'You owe'
          ? 'Your share, less what you’ve paid.'
          : parts
            ? 'What you’ve paid, less your share.'
            : null
  const hasSum = !!view && (view.rows.length > 0 || perPerson.length > 0)
  const missing = position.expensesMissingRate.length

  return (
    <Card noPadding>
      <div className="space-y-3 p-4">
        <div>
          <h2 className="break-words text-[var(--text-primary)]">
            {square ? (
              <span className="block text-title">All square</span>
            ) : parts ? (
              <>
                <span className="block text-body font-medium">{parts[1]} </span>
                <span className={`block text-title tabular-nums ${parts[1] === "You're owed" ? 'text-[var(--text-success)]' : ''}`}>{parts[2]}</span>
              </>
            ) : (
              <span className="block text-heading">{view ? view.headline : '—'}</span>
            )}
          </h2>
          {line && <p className="text-meta text-[var(--text-secondary)]">{line}</p>}
          {view?.note && <p className="text-meta text-[var(--text-secondary)]">{view.note}</p>}
        </div>

        {missing > 0 && (
          <Banner tone="warn">
            {missing} expense{missing === 1 ? ' has' : 's have'} no exchange rate, so {missing === 1 ? "it isn't" : "they aren't"} counted.
          </Banner>
        )}

        {!square && (
          <Button variant={settleIsSecondary ? 'secondary' : 'primary'} fullWidth onClick={onSettleUp}>
            Settle up
          </Button>
        )}
      </div>

      <div className="border-t border-[var(--border-subtle)]">
        {view?.settleHint && (
          <Row
            leading={<Icon name="warning" />}
            title={view.settleHint}
            action={
              <Button variant="quiet" size="sm" onClick={onSeeDuplicates ?? onSettleUp}>
                Look
              </Button>
            }
          />
        )}
        {view?.unclaimedNotice && (
          // One receipt: straight to it. Several: the sum sheet lists them.
          <Row
            title={<span className="font-normal">{view.unclaimedNotice.text}</span>}
            meta={view.unclaimedNotice.receipts.map((r) => r.label).join(' · ')}
            to={view.unclaimedNotice.receipts.length === 1 && view.unclaimedNotice.receipts[0].claimCode ? `/claim/${view.unclaimedNotice.receipts[0].claimCode}` : undefined}
            onClick={view.unclaimedNotice.receipts.length > 1 ? () => setSumOpen(true) : undefined}
          />
        )}
        {hasSum && <Row title="How this adds up" meta={sumMeta} onClick={() => setSumOpen(true)} aria-haspopup="dialog" />}
        {expenses.length > missing && <Row title="By category and day" meta="What you paid and owe" onClick={onSeeMyBreakdown} aria-haspopup="dialog" />}
        {openRow && <Row title="Open Settle up" meta="Statement, past payments and export" onClick={onSettleUp} />}
        {!alone && onRecordPayment !== null && <Row title="Record a payment" onClick={onRecordPayment ?? onSettleUp} />}
      </div>

      <Modal isOpen={sumOpen} onClose={() => setSumOpen(false)} title="How this adds up" size="md">
        {view && (
          <div className="space-y-4">
            {view.rows.length > 0 && (
              <dl className="space-y-1 text-body">
                {view.rows.map((row) => (
                  <div
                    key={row.key}
                    className={`flex items-baseline justify-between gap-3 ${row.strong ? 'border-t border-[var(--border-subtle)] pt-1 font-semibold text-[var(--text-primary)]' : 'text-[var(--text-secondary)]'}`}
                  >
                    <dt className="min-w-0">
                      {row.sign && <span className="inline-block w-4 text-[var(--text-muted)]" aria-hidden="true">{row.sign}</span>}
                      {row.label}
                    </dt>
                    {row.amount && <dd className="shrink-0 tabular-nums">{row.amount}</dd>}
                  </div>
                ))}
              </dl>
            )}
            {view.unclaimedNotice && view.unclaimedNotice.receipts.length > 1 && (
              <div className="-mx-4">
                {view.unclaimedNotice.receipts.map((r) => (
                  <Row key={r.key} title={r.label} meta={`${r.amount} not claimed`} to={r.claimCode ? `/claim/${r.claimCode}` : undefined} />
                ))}
              </div>
            )}
            {view.footnote && <p className="text-meta text-[var(--text-muted)]">{view.footnote}</p>}
            {view.foreignNote && <p className="text-meta text-[var(--text-muted)]">{view.foreignNote}</p>}

            {perPerson.length > 0 && (
              <div className="-mx-4">
                {perPerson.map((row) => {
                  const person = byUserId.get(row.userId)
                  const personName = person?.user?.full_name || person?.user?.email || 'Former member'
                  const theyOweMe = row.netMinor > 0
                  const isOpen = expandedPersonId === row.userId
                  const ledger = isOpen
                    ? computePairwiseLedger(expenses, settlementsWithCarryovers, currentUserId, row.userId, baseCurrency)
                    : []
                  return (
                    <div key={row.userId} className="border-t border-[var(--border-subtle)]">
                      <Row
                        leading={<UserAvatar avatarData={person?.user} size="xs" alt="" />}
                        title={personName}
                        meta={`${theyOweMe ? 'owes you' : 'you owe'} ${formatMoneyMinor(Math.abs(row.netMinor), baseCurrency)}`}
                        metaTone={theyOweMe ? 'success' : 'muted'}
                        onClick={() => setExpandedPersonId((v) => (v === row.userId ? null : row.userId))}
                        aria-expanded={isOpen}
                        chevron={false}
                        trailing={<Icon name={isOpen ? 'up' : 'down'} size={20} className="text-[var(--text-muted)]" />}
                      />
                      {isOpen && (
                        <div className="space-y-2 px-4 pb-3">
                          {ledger.map((entry) => (
                            <div key={entry.id} className="flex items-baseline gap-2 text-meta">
                              <span className="w-12 shrink-0 tabular-nums text-[var(--text-muted)]">{ledgerDateLabel(entry.date)}</span>
                              <span className="min-w-0 flex-1 break-words text-[var(--text-secondary)]">
                                {entry.kind === 'expense' ? entry.label : ledgerEntryLabel(entry, personName)}
                                {entry.note && <span className="text-[var(--text-muted)]"> · {entry.note}</span>}
                                {entry.pending && <span className="text-[var(--text-warn)]"> · pending</span>}
                              </span>
                              <span className={`shrink-0 font-medium tabular-nums ${entry.amountMinor >= 0 ? 'text-[var(--text-success)]' : 'text-[var(--text-primary)]'}`}>
                                {entry.amountMinor >= 0 ? '+' : '−'}
                                {formatMoneyMinor(Math.abs(entry.amountMinor), baseCurrency)}
                              </span>
                            </div>
                          ))}
                          <p className="text-meta text-[var(--text-muted)]">
                            + raises what {personName} owes you · − lowers it{ledger.some((e) => e.pending) ? ' · pending payments not counted yet' : ''}
                          </p>
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )}

            <Button variant="secondary" fullWidth onClick={onSeeMyBreakdown}>
              See what's in it
            </Button>
          </div>
        )}
      </Modal>
    </Card>
  )
}
