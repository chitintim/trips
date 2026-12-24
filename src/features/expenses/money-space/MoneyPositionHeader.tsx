import { formatDateShort } from '../../../lib/time'
import { Fragment, useMemo, useState } from 'react'
import { useTrips } from '../../../lib/queries/useTrip'
import { Banner, Button, Card, Icon, Modal, Row, UserAvatar } from '../../../components/ui'
import { formatMoneyMinor } from '../lib/formatMoney'
import { expenseLedgerLines, withMoneyParticipants } from '../lib/balances'
import { positionParagraphs } from './positionSentence'
import { myPayments, paymentWords } from './myPayments'
import { explainMoneyPosition } from '../../../lib/cost/moneyEquation'
import { buildMoneyPositionView, visiblePairRows } from './moneyPositionView'
import { computeMoneyPosition, computePairwiseLedger, mergeSettlementsWithUsableCarryovers } from './moneyPosition'
import type { PairwiseLedgerEntry } from './moneyPosition'
import { countWaiting, findDuplicatePayments } from '../../../lib/money/position'
import type { ExpenseWithDetails } from '../../../lib/queries/useExpenses'
import type { Settlement, SettlementCarryover } from '../../../lib/queries/useSettlements'
import type { ParticipantWithUser } from '../../../lib/queries/useTrip'

export interface MoneyPositionHeaderProps {
  expenses: ExpenseWithDetails[]
  settlements: Settlement[]
  /** Already-folded cross-trip carryovers for this trip (as fold target) -- folded into the SAME balance math settlements use, so this header agrees with Settle Up. */
  carryovers?: SettlementCarryover[]
  participants: ParticipantWithUser[]
  /** Debts of this trip that were brought into another one, in words (see carriedAway.ts). */
  moved?: string[]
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
  /** "By category and day": pushes My Spending as a screen. */
  onSeeMyBreakdown: () => void
  /** A payment is waiting to be confirmed above: "Settle up" steps back to outlined. */
  settleIsSecondary?: boolean
  /** The trip is over (and not frozen): the line under the amount says to settle up. */
  tripOver?: boolean
  /** One of "The biggest parts" was tapped: open that expense to read. */
  onOpenExpense?: (expenseId: string) => void
  /** source trip id -> name, for money carried over from another trip. */
  tripNames?: Readonly<Record<string, string>>
}

/** Short human date for a ledger entry line ("1 Jul"). */
function ledgerDateLabel(date: string): string {
  if (!date) return ''
  return formatDateShort(date)
}

/** Said under a person's lines when a second look-alike payment was left out of them. */
const COUNTED_ONCE = 'A payment that looks recorded twice is counted once.'

/** What a non-expense ledger entry IS, viewer-relative: sign already encodes direction (+ = the current user paid / is owed more). */
function ledgerEntryLabel(entry: PairwiseLedgerEntry, counterpartyName: string): string {
  if (entry.kind === 'carryover') return 'Carried over from another trip'
  const sent = entry.amountMinor >= 0
  const words = sent ? `You paid ${counterpartyName}` : `${counterpartyName} paid you`
  return entry.pending ? `${words} · waiting for ${sent ? counterpartyName : 'you'} to confirm` : words
}

/**
 * The top of Money: what you owe (plain ink) or are owed (green), the sentence that adds it up, "Settle up" with "Record a payment", then
 * "How this adds up" (the sum, the biggest parts, person by person with who to pay, and "By category and day"). Built on the same balance
 * maths as every other money surface.
 */
export function MoneyPositionHeader(props: MoneyPositionHeaderProps) {
  // The trips list is read only where a debt carried over from another trip has to be named.
  return props.carryovers?.length ? <WithTripNames {...props} /> : <PositionCard {...props} />
}

function WithTripNames(props: MoneyPositionHeaderProps) {
  const { data: trips = [] } = useTrips()
  return <PositionCard {...props} tripNames={Object.fromEntries(trips.map((t) => [t.id, t.name]))} />
}

function PositionCard({
  expenses,
  settlements,
  carryovers = [],
  participants,
  allParticipants = [],
  moved = [],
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
  onOpenExpense,
  tripNames,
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
  const explained = useMemo(() => {
    if (!currentUserId) return null
    const names: Record<string, string> = {}
    for (const p of [...allParticipants, ...participants]) names[p.user_id] = p.user?.full_name || 'someone'
    const equation = explainMoneyPosition({
        expenses,
        settlements,
        participantUserIds: participants.map((p) => p.user_id),
        currentUserId,
        baseCurrency,
        carryovers,
        frozen,
        inputsSettled,
        names,
        carryoverTripNames: tripNames,
    })
    return { equation, view: buildMoneyPositionView(equation) }
  }, [expenses, settlements, carryovers, participants, allParticipants, currentUserId, baseCurrency, frozen, inputsSettled, tripNames])
  const view = explained?.view ?? null
  const equation = explained?.equation
  const sentence = equation ? positionParagraphs(equation) : []
  // The sentence already says what is waiting. The headline's second line stays where it says more: sent too much, "hasn't arrived", changed since
  // frozen, a payment waiting the other way ("Confirm it first."), and a payment that looks recorded twice.
  const noteAddsSomething =
    !!equation &&
    (equation.stale ||
      equation.overpaid > 0 ||
      (equation.position < 0 && equation.receivedWaiting > 0) ||
      (equation.position > 0 && equation.sentWaiting > 0) ||
      equation.hasDuplicatePayments ||
      [...equation.sentPayments, ...equation.receivedPayments].some((p) => p.disputed))

  const nameOf = (id: string) => byUserId.get(id)?.user?.full_name || (byUserId.get(id)?.user ? 'Someone' : 'Former member')
  const toPayWords =
    sumOpen && currentUserId
      ? paymentWords(
          myPayments({ expenses, settlements, carryovers, active: participants, all: allParticipants, me: currentUserId, baseCurrency, frozen }),
          currentUserId,
          nameOf
        )
      : null
  const biggest =
    sumOpen && currentUserId
      ? expenses
          .map((e) => ({ expense: e, minor: expenseLedgerLines(e, baseCurrency)?.owed.get(currentUserId) ?? 0 }))
          .filter((x) => x.minor > 0)
          .sort((a, b) => b.minor - a.minor)
          .slice(0, 3)
      : []

  // Frozen and square: the pair figures are routing and old rounding, not debts, so none are listed (see visiblePairRows).
  const perPerson = visiblePairRows(position.perPerson, { frozen, square: !!view?.square, toleranceMinor: 0 })

  // The same people and usable carryovers computeMoneyPosition used -- the
  // per-pair ledger must read the same rows or its lines wouldn't sum to the
  // net shown on the row above. It counts the waiting payments itself.
  const settlementsWithCarryovers = useMemo(
    () =>
      mergeSettlementsWithUsableCarryovers(
        settlements,
        carryovers,
        baseCurrency,
        withMoneyParticipants(participants.map((p) => p.user_id), expenses, countWaiting(settlements, baseCurrency), baseCurrency, carryovers)
      ),
    [expenses, settlements, carryovers, baseCurrency, participants]
  )

  const square = view?.square ?? position.kind === 'settled'
  // "You owe £1,205.45" reads as two lines: the words, then the figure. Longer headlines stay one sentence.
  const parts = view && !square ? /^(You owe|You're owed) (.+)$/.exec(view.headline) : null
  // Nothing was ever recorded and there is nobody to pay: no rows about paying.
  const alone = expenses.length + settlements.length + carryovers.length === 0 && !participants.some((p) => p.user_id !== currentUserId)
  // Settle up (statement, past payments, export) is always one tap away: a row when square, where there is no button.
  const openRow = !alone && square
  const line = frozen ? (
    <>
      <span className="text-[var(--text-primary)]">Balances are frozen.</span> <span className="text-[var(--text-muted)]">Expenses can’t be added or changed while people settle up.</span>
    </>
  ) : square ? (
    expenses.length > 0 ? 'Nobody owes you, and you owe nothing.' : 'Nothing to settle yet.'
  ) : tripOver ? (
    'The trip is over. Settle up while everyone remembers.'
  ) : null
  // "Record a payment" sits beside "Settle up", so the list starts higher; where there is no button it is a row.
  const canRecord = !alone && onRecordPayment !== null
  const missing = position.expensesMissingRate.length
  const hasSum = !!view && (view.rows.length > 0 || perPerson.length > 0 || expenses.length > missing)

  return (
    <Card noPadding>
      <div className="space-y-2 px-4 py-3">
        <div>
          <h2 data-focus-next="" className="break-words text-[var(--text-primary)]">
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
          {!square && sentence.length > 0 && (
            <div className="text-meta text-[var(--text-secondary)]" data-testid="position-sentence">
              {sentence.map((p, i) => (
                <Fragment key={p}>
                  {i > 0 && ' '}
                  <p>{p}</p>
                </Fragment>
              ))}
            </div>
          )}
          {view?.note && noteAddsSomething && <p className="text-meta text-[var(--text-secondary)]">{view.note}</p>}
          {moved.map((line) => (
            <p key={line} className="text-meta text-[var(--text-warn)]">
              {line}
            </p>
          ))}
        </div>

        {missing > 0 && (
          <Banner tone="warn">
            {missing} expense{missing === 1 ? ' has' : 's have'} no exchange rate, so {missing === 1 ? "it isn't" : "they aren't"} counted.
          </Banner>
        )}

        {!square && (
          <div className="flex flex-wrap gap-2">
            <Button write variant={settleIsSecondary ? 'secondary' : 'primary'} className="flex-1" onClick={onSettleUp}>
              Settle up
            </Button>
            {canRecord && (
              <Button write variant="quiet" className="max-w-full flex-1" onClick={onRecordPayment ?? onSettleUp}>
                Record a payment
              </Button>
            )}
          </div>
        )}
      </div>

      <div className="inset-line">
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
            title={<span className="text-meta font-normal">{view.unclaimedNotice.text}</span>}
            meta={view.unclaimedNotice.receipts.map((r) => r.label).join(' · ')}
            to={view.unclaimedNotice.receipts.length === 1 && view.unclaimedNotice.receipts[0].claimCode ? `/claim/${view.unclaimedNotice.receipts[0].claimCode}` : undefined}
            onClick={view.unclaimedNotice.receipts.length > 1 ? () => setSumOpen(true) : undefined}
          />
        )}
        {hasSum && <Row title="How this adds up" onClick={() => setSumOpen(true)} aria-haspopup="dialog" />}
        {openRow && <Row write title="Open Settle up" meta="Statement, past payments and export" onClick={onSettleUp} />}
        {square && canRecord && <Row write title="Record a payment" onClick={onRecordPayment ?? onSettleUp} />}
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
                      {row.sign && (
                        <>
                          <span className="inline-block w-4 text-[var(--text-muted)]" aria-hidden="true">{row.sign}</span>
                          <span className="sr-only">{row.sign === '+' ? 'plus ' : 'minus '}</span>
                        </>
                      )}
                      {row.label}
                    </dt>
                    {row.amount && <dd className="shrink-0 tabular-nums">{row.amount}</dd>}
                  </div>
                ))}
              </dl>
            )}
            {view.unclaimedNotice && view.unclaimedNotice.receipts.length > 1 && (
              <div className="-mx-[16px]">
                {view.unclaimedNotice.receipts.map((r) => (
                  <Row key={r.key} title={r.label} meta={`${r.amount} not claimed`} to={r.claimCode ? `/claim/${r.claimCode}` : undefined} />
                ))}
              </div>
            )}
            {view.footnote && <p className="text-meta text-[var(--text-muted)]">{view.footnote}</p>}
            {view.foreignNote && <p className="text-meta text-[var(--text-muted)]">{view.foreignNote}</p>}

            {biggest.length > 0 && (
              <section>
                <h3 className="pb-1 text-body font-semibold text-[var(--text-primary)]">The biggest parts</h3>
                <div className="-mx-[16px]">
                  {biggest.map(({ expense, minor }) => (
                    <Row
                      key={expense.id}
                      title={expense.description}
                      trailing={formatMoneyMinor(minor, baseCurrency)}
                      onClick={onOpenExpense ? () => onOpenExpense(expense.id) : undefined}
                      aria-haspopup="dialog"
                    />
                  ))}
                </div>
              </section>
            )}

            {perPerson.length > 0 && (
              <section>
              <h3 className="text-body font-semibold text-[var(--text-primary)]">Where it comes from, person by person</h3>
              <p className="pb-1 text-meta text-[var(--text-secondary)]">
                This isn't who to pay.{toPayWords ? ` To settle up, ${toPayWords}.` : ' There is nothing left to pay.'}
              </p>
              <div className="-mx-[16px]">
                {perPerson.map((row) => {
                  const person = byUserId.get(row.userId)
                  const personName = person?.user?.full_name || (person?.user ? 'Someone' : 'Former member')
                  const theyOweMe = row.netMinor > 0
                  const isOpen = expandedPersonId === row.userId
                  const ledger = isOpen ? computePairwiseLedger(expenses, settlementsWithCarryovers, currentUserId, row.userId, baseCurrency) : []
                  const twice =
                    isOpen &&
                    findDuplicatePayments(settlements, baseCurrency).some(
                      (g) => g.currency === baseCurrency && g.rows.some((r) => r.status === 'marked_paid') && [g.from, g.to].includes(row.userId) && [g.from, g.to].includes(currentUserId ?? '')
                    )
                  return (
                    <div key={row.userId} className="row-line">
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
                              </span>
                              <span className={`shrink-0 font-medium tabular-nums ${entry.amountMinor >= 0 ? 'text-[var(--text-success)]' : 'text-[var(--text-primary)]'}`}>
                                {entry.amountMinor >= 0 ? '+' : '−'}
                                {formatMoneyMinor(Math.abs(entry.amountMinor), baseCurrency)}
                              </span>
                            </div>
                          ))}
                          <p className="text-meta text-[var(--text-muted)]">
                            + raises what {personName} owes you · − lowers it
                          </p>
                          {twice && <p className="text-meta text-[var(--text-muted)]">{COUNTED_ONCE}</p>}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
              </section>
            )}

            {expenses.length > missing && (
              <Button variant="secondary" fullWidth onClick={onSeeMyBreakdown} aria-haspopup="dialog">
                By category and day
              </Button>
            )}
          </div>
        )}
      </Modal>
    </Card>
  )
}
