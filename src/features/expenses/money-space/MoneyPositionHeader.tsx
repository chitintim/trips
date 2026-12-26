import { formatDateShort } from '../../../lib/time'
import { Fragment, useMemo, useState, type ReactNode } from 'react'
import { useTrips } from '../../../lib/queries/useTrip'
import { Banner, Button, Card, Disclosure, Icon, Modal, Note, Row, UserAvatar } from '../../../components/ui'
import { MetaText } from '../../../components/ui/MetaText'
import { SumRows } from '../components/SumRows'
import { SAVING_PAYMENT } from '../../../lib/queries/moneySaving'
import { mayRecord, payGate } from '../../../lib/money/payGate'
import { paymentWaitingFor } from '../lib/heldWords'
import { ON_HOLD_LINE, settleWhileLine } from '../lib/askWords'
import { holdWords } from '../../../lib/money/positionWords'
import { pairAmount } from '../../../lib/money/positionWords'
import { firstNames } from '../settle-up/firstNames'
import { toMinorUnits } from '../../../lib/money/minorUnits'
import { formatMoney } from '../lib/formatMoney'
import { formatMoneyMinor } from '../lib/formatMoney'
import { expenseLedgerLines, withMoneyParticipants } from '../lib/balances'
import { positionParagraphs } from './positionSentence'
import { myPayments, paymentWords } from './myPayments'
import { explainMoneyPosition, type FrozenReader } from '../../../lib/cost/moneyEquation'
import { buildMoneyPositionView, visiblePairRows } from './moneyPositionView'
import { computeMoneyPosition, computePairwiseLedger, mergeSettlementsWithUsableCarryovers } from './moneyPosition'
import type { PairwiseLedgerEntry } from './moneyPosition'
import { countWaiting, findDuplicatePayments } from '../../../lib/money/position'
import { largestGroup, lookAlikeLead } from '../../../lib/money/lookAlikeLead'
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
  /** A payment is being recorded: "Record a payment" waits (`useSavingPayment`). */
  saving?: boolean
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
  /** The cards for payments waiting for this person, drawn under the words and above the buttons. */
  confirm?: ReactNode
  /** Who is reading, for the line that says a frozen trip's amounts have changed. */
  frozenReader?: FrozenReader
}

/** Short human date for a ledger entry line ("1 Jul"). */
function ledgerDateLabel(date: string): string {
  if (!date) return ''
  return formatDateShort(date)
}

/** Said under a person's lines when a second look-alike payment was left out of them. */
const countedOnce = (count: number) => `${lookAlikeLead(count)} here look the same, so only one is in the sum.`

/** What a line that is not an expense IS, said to the reader (141 section 2.4). `rowNet`: what the pair's row comes to. */
function ledgerEntryLabel(entry: PairwiseLedgerEntry, name: string, carryovers: SettlementCarryover[], tripNames: Readonly<Record<string, string>>, rowNet: number): string {
  if (entry.kind === 'carryover') {
    const c = carryovers.find((x) => `carryover:${x.id}` === entry.id)
    const trip = c ? tripNames[c.movedTo ?? c.source_trip_id] : undefined
    if (c?.movedTo) return `Now on ${trip ?? 'another trip'}`
    return `From ${trip ?? 'another trip'}`
  }
  const sent = entry.amountMinor >= 0
  if (!entry.pending) return sent ? `You paid ${name}` : `${name} paid you`
  const words = sent ? `You sent ${name} money · not confirmed yet` : `${name} says they sent you money · not confirmed yet`
  // money that went the other way from the debt adds to it: it will have to be paid back
  return Math.sign(entry.amountMinor) === Math.sign(rowNet) ? `${words} · to be paid back` : words
}

/** One person's lines as a sum: in a "you owe" row every sign is turned round, so that they stand under the figure (141 M83). Colour says who gains. */
function ledgerRows(ledger: PairwiseLedgerEntry[], rowNet: number, currency: string, label: (e: PairwiseLedgerEntry) => string) {
  const side = rowNet >= 0 ? 1 : -1
  return ledger.map((entry) => {
    const plus = entry.amountMinor * side >= 0
    const date = ledgerDateLabel(entry.date)
    return {
      key: entry.id,
      label: entry.kind === 'expense' ? entry.label : label(entry),
      sign: plus ? ('+' as const) : ('−' as const),
      spoken: plus ? ('plus' as const) : ('less' as const),
      amount: formatMoneyMinor(Math.abs(entry.amountMinor), currency),
      minor: Math.abs(entry.amountMinor),
      note: [date, entry.note].filter(Boolean).join(', ') || undefined,
      strong: false,
      good: entry.amountMinor >= 0,
    }
  })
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
  currentUserId,
  baseCurrency,
  frozen = false,
  inputsSettled = true,
  onSettleUp,
  onRecordPayment,
  saving = false,
  onSeeDuplicates,
  onSeeMyBreakdown,
  settleIsSecondary = false,
  tripOver = false,
  onOpenExpense,
  tripNames,
  confirm,
  frozenReader,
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
    const names = firstNames(allParticipants, participants)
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
        frozenReader,
    })
    return { equation, view: buildMoneyPositionView(equation) }
  }, [expenses, settlements, carryovers, participants, allParticipants, currentUserId, baseCurrency, frozen, inputsSettled, tripNames, frozenReader])
  const view = explained?.view ?? null
  const equation = explained?.equation
  const sentence = equation ? positionParagraphs(equation) : []
  const shortNames = firstNames(allParticipants, participants)
  const nameOf = (id: string) => shortNames[id] ?? 'Former member'
  // Who is paid and who pays: the rows Settle up offers. Money sent beyond a debt is not asked for until it is confirmed (143 item 2).
  const gateOf = (id: string | undefined) => payGate({ expenses, settlements, participantIds: participants.map((p) => p.user_id), baseCurrency, carryovers, frozen }, id)
  const gate = gateOf(currentUserId)
  const hold = gate.kind === 'onHold' && currentUserId ? holdWords(gate.hold, currentUserId, currentUserId, nameOf) : null
  // Every row of the list that touches them. One the gate will not ask for keeps its line and says why: an amount on hold is not gone.
  // (Somebody held has their own words, and no line of theirs to pay.)
  const listed = currentUserId
    ? myPayments({ expenses, settlements, carryovers, active: participants, all: allParticipants, me: currentUserId, baseCurrency, frozen }).flatMap((p) => {
        const theirs = gateOf(p.from)
        if (theirs.kind === 'held') return p.from === currentUserId ? [] : [{ ...p, waits: paymentWaitingFor(nameOf(p.from)) }]
        return [theirs.kind === 'onHold' ? { ...p, waits: ON_HOLD_LINE } : p]
      })
    : []
  const payments = listed.filter((p) => !p.waits)
  // An amount owed is followed at once by to whom (142 6.1 row 11): only where the rows I pay come to the figure.
  const owedTo = (() => {
    if (!equation || equation.headline.kind !== 'owe' || payments.some((p) => p.to === currentUserId)) return null
    const mine = payments.filter((p) => p.from === currentUserId)
    if (mine.reduce((sum, p) => sum + toMinorUnits(p.amount, baseCurrency), 0) !== toMinorUnits(equation.remainingToPay, baseCurrency)) return null
    return mine.length === 1 ? `To ${nameOf(mine[0]!.to)}` : mine.length > 1 ? `To ${mine.length} people` : null
  })()
  const toPayWords = currentUserId ? paymentWords(listed, currentUserId, nameOf) : null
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
      {/* "while people settle up" is not said where nobody is paying, or beside "the amounts have changed since they were frozen" */}
      <span className="text-[var(--text-primary)]">Balances are frozen.</span> <span className="text-[var(--text-muted)]">{square || view?.stale ? 'Nobody can add or change an expense.' : 'Expenses can’t be added or changed while people settle up.'}</span>
    </>
  ) : square ? (
    expenses.length > 0 ? 'Nobody owes you, and you owe nothing.' : 'Nothing to settle yet.'
  ) : tripOver && !view?.held && mayRecord(gate) && equation?.headline.kind !== 'sent_waiting' && equation?.headline.kind !== 'overpaid' ? (
    // not said to somebody who has sent everything and is waiting, nor to one held or on hold: there is nothing for them to pay now
    settleWhileLine(gate)
  ) : null
  // "Record a payment" sits beside "Settle up", so the list starts higher; where there is no button it is a row.
  const canRecord = !alone && onRecordPayment !== null
  const missing = position.expensesMissingRate.length
  const hasSum = !!view && (view.sums.length > 0 || perPerson.length > 0 || expenses.length > missing)

  return (
    <Card noPadding>
      <div className="@container px-[16px] pb-2 pt-3">
        <div>
          <h2 data-focus-next="" className="text-balance break-words text-[var(--text-primary)]">
            {square ? (
              <span className="block text-title">All square</span>
            ) : parts ? (
              <>
                <span className="block text-body font-medium">{parts[1]} </span>
                {/* where the figure would not fit beside itself (large text on a small phone) it is one size down, never broken */}
                <span className={`block text-title tabular-nums @max-[9em]:text-heading ${parts[1] === "You're owed" ? 'text-[var(--text-success)]' : ''}`}>{parts[2]}</span>
              </>
            ) : (
              <span className="block text-heading">{view ? view.headline : '—'}</span>
            )}
          </h2>
          {owedTo && <p className="text-body text-[var(--text-secondary)]">{owedTo}</p>}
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
          {view?.why && <Note>{view.why}</Note>}
          {view?.next && <Note>{view.next}</Note>}
          {/* no "Counting…" line here: the why line has said it and the card to answer it is just below (triage F5) */}
          {view?.unlisted && <Note>{view.unlisted}</Note>}
          {view?.stale && <Note tone="warn">{view.stale}</Note>}
          {view?.held?.note && <Note>{view.held.note}</Note>}
          {hold && <Note tone="warn">{hold}</Note>}
        </div>
      </div>
      {confirm}
      <div className="space-y-2 px-[16px] pb-3 empty:hidden">
        {missing > 0 && (
          <Banner tone="warn">
            {missing} expense{missing === 1 ? ' has' : 's have'} no exchange rate, so {missing === 1 ? "it isn't" : "they aren't"} counted.
          </Banner>
        )}

        {!square && (
          <div className="flex flex-wrap gap-2">
            <Button variant={settleIsSecondary || view?.held || hold ? 'secondary' : 'primary'} className="max-w-full flex-auto" onClick={onSettleUp}>
              Settle up
            </Button>
            {canRecord && (
              <Button write variant="quiet" className="max-w-full flex-auto" isLoading={saving} onClick={onRecordPayment ?? onSettleUp}>
                Record a payment
                {saving && <span className="sr-only"> {SAVING_PAYMENT}</span>}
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
                See the payments
              </Button>
            }
          />
        )}
        {view?.unclaimedNotice && (
          // One receipt: straight to it. Several: the sum sheet lists them.
          <Row
            title={<span className="text-meta font-normal">{view.unclaimedNotice.text}</span>}
            meta={<MetaText parts={view.unclaimedNotice.receipts.map((r) => r.label)} />}
            to={view.unclaimedNotice.receipts.length === 1 && view.unclaimedNotice.receipts[0].claimCode ? `/claim/${view.unclaimedNotice.receipts[0].claimCode}` : undefined} // copy-ok: a route
            onClick={view.unclaimedNotice.receipts.length > 1 ? () => setSumOpen(true) : undefined}
          />
        )}
        {hasSum && <Row title="How this adds up" onClick={() => setSumOpen(true)} aria-haspopup="dialog" />}
        {openRow && <Row title="Open Settle up" meta="Statement, past payments and export" onClick={onSettleUp} />}
        {square && canRecord && <Row write title="Record a payment" blocked={saving ? { text: SAVING_PAYMENT } : null} onClick={onRecordPayment ?? onSettleUp} />}
      </div>

      <Modal isOpen={sumOpen} onClose={() => setSumOpen(false)} title="How this adds up" size="md">
        {view && (
          <div className="space-y-4">
            {/* The answer first: the total is seen without scrolling (142 6.2). */}
            <p className="break-words text-title tabular-nums text-[var(--text-primary)]">{view.headline}</p>
            {view.sums.map((sum) => (
              <section key={sum.heading ?? 'sum'}>
                {sum.heading && <h3 className="pb-2 text-body font-semibold text-[var(--text-primary)]">{sum.heading}</h3>}
                <SumRows rows={sum.rows} />
              </section>
            ))}
            {view.unclaimedNotice && view.unclaimedNotice.receipts.length > 1 && (
              <div className="-mx-[16px]">
                {view.unclaimedNotice.receipts.map((r) => (
                  <Row key={r.key} title={r.label} meta={`${r.amount} not picked yet`} to={r.claimCode ? `/claim/${r.claimCode}` : undefined} /> /* copy-ok: the /claim/ route */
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

            {/* Payments first, then where they come from: side by side the two read as a contradiction (142 6.2). */}
            {listed.length > 0 && (
              <section>
                <h3 className="text-body font-semibold text-[var(--text-primary)]">To settle up</h3>
                <div className="-mx-[16px]">
                  {listed.map((p) => (
                    <Row
                      key={`${p.from}:${p.to}`}
                      title={p.from === currentUserId ? `You pay ${nameOf(p.to)}` : `${nameOf(p.from)} pays you`}
                      meta={p.waits}
                      trailing={formatMoney(p.amount, p.currency)}
                    />
                  ))}
                </div>
              </section>
            )}

            {perPerson.length > 0 && (
              <div className="-mx-[16px]">
                <Disclosure title="Between you and each person">
                  <div className="px-4 pb-1">
                    <Note>
                      {toPayWords
                        ? `This is only what the two of you paid for each other. Settle up combines it all into fewer payments, so the amounts there are different: ${toPayWords}.`
                        : `This is only what the two of you paid for each other.${view.held ? ` ${view.held.alone}` : gate.kind === 'nothing' ? " There's nothing left to pay." : ''}`}
                    </Note>
                  </div>
                  {perPerson.map((row) => {
                    const person = byUserId.get(row.userId)
                    const personName = person?.user?.full_name || (person?.user ? 'Someone' : 'Former member')
                    const theyOweMe = row.netMinor > 0
                    const isOpen = expandedPersonId === row.userId
                    const ledger = isOpen ? computePairwiseLedger(expenses, settlementsWithCarryovers, currentUserId, row.userId, baseCurrency) : []
                    const twice = isOpen
                      ? largestGroup(
                          findDuplicatePayments(settlements, baseCurrency).filter(
                            (g) => g.currency === baseCurrency && g.rows.some((r) => r.status === 'marked_paid') && [g.from, g.to].includes(row.userId) && [g.from, g.to].includes(currentUserId ?? '')
                          )
                        )
                      : 0
                    return (
                      <div key={row.userId} className="row-line">
                        <Row
                          leading={<UserAvatar avatarData={person?.user} size="xs" alt="" />}
                          title={personName}
                          meta={pairAmount(theyOweMe, formatMoneyMinor(Math.abs(row.netMinor), baseCurrency), !!view.held)}
                          metaTone={theyOweMe ? 'success' : 'muted'}
                          onClick={() => setExpandedPersonId((v) => (v === row.userId ? null : row.userId))}
                          aria-expanded={isOpen}
                          chevron={false}
                          trailing={<Icon name={isOpen ? 'up' : 'down'} size={20} className="text-[var(--text-muted)]" />}
                        />
                        {isOpen && (
                          <div className="space-y-2 px-4 pb-3">
                            <SumRows rows={ledgerRows(ledger, row.netMinor, baseCurrency, (e) => ledgerEntryLabel(e, nameOf(row.userId), carryovers, tripNames ?? {}, row.netMinor))} />
                            <p className="text-meta text-[var(--text-muted)]">
                              <MetaText
                                text={
                                  theyOweMe
                                    ? `+ adds to what ${nameOf(row.userId)} owes you · − takes off it`
                                    : view.held
                                      ? `+ adds to what would go back to ${nameOf(row.userId)} · − takes off it`
                                      : `+ adds to what you owe ${nameOf(row.userId)} · − takes off it`
                                }
                              />
                            </p>
                            {twice > 0 && <p className="text-meta text-[var(--text-muted)]">{countedOnce(twice)}</p>}
                          </div>
                        )}
                      </div>
                    )
                  })}
                </Disclosure>
              </div>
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
