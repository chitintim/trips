/**
 * The one honest line about what the trip costs a person (P18). Pure. It arranges figures that already exist and never adds a guess to a real one: once
 * anything is logged the figure is the logged one (Money's own "Your share of everything"), and what is still only planned is said beside it, on its own,
 * and only when it cannot already be in the logged figure.
 */
import { settleUpOnHoldText } from '../../../lib/todos/copy'
import { finalPayLine, payNowLine } from '../../expenses/lib/askWords'
import type { PayGate } from '../../../lib/money/payGate'
import { withCounting } from '../../../lib/money/positionWords'
import { formatMoney, formatMoneyRange } from '../../../lib/money/format'
import { fromMinorUnits, toMinorUnits } from '../../../lib/money/minorUnits'
import { matchOptionExpenses, type YourCostLine, type YourCostModel } from '../../../lib/cost/yourCost'
import type { Booking } from '../../../lib/queries/useBookings'
import type { ExpenseWithDetails } from '../../../lib/queries/useExpenses'
import type { SectionWithOptions } from '../../../lib/queries/usePlanning'
import type { TimelineEvent } from '../../../types'

export const SOME_MAY_BE_IN = 'Some planned costs may already be in here.'
export const WAITLIST_COST = 'You’ll see your costs if you get a place.'

export interface PlannedData {
  expenses: ReadonlyArray<ExpenseWithDetails>
  bookings: ReadonlyArray<Booking>
  sections: ReadonlyArray<SectionWithOptions>
  events: ReadonlyArray<TimelineEvent>
}

/** Which kind of expense a planned cost would be logged as. Null: it cannot be told, so any loose expense might be it. */
function categoryOf(line: YourCostLine, events: ReadonlyArray<TimelineEvent>): string | null {
  const word = line.kind === 'event' ? events.find((e) => `event:${e.id}` === line.id)?.category : line.sectionType
  switch (word) {
    case 'accommodation':
      return 'accommodation'
    case 'transport':
    case 'travel':
    case 'flight':
    case 'flights':
      return 'transport'
    case 'activity':
    case 'activities':
    case 'lessons':
      return 'activities'
    case 'equipment':
      return 'equipment'
    case 'food':
    case 'meal':
    case 'dining':
      return 'food'
    default:
      return null
  }
}

/** The expenses already tied to the thing this line is about, by the same matching Your cost uses. */
function linkedTo(line: YourCostLine, data: PlannedData): ExpenseWithDetails[] {
  const { expenses, bookings, sections, events } = data
  const ofOptions = (ids: string[]) => ids.flatMap((id) => matchOptionExpenses(id, bookings, expenses))
  if (line.deepLink.type === 'question') {
    const sectionId = line.deepLink.sectionId
    const optionId = line.deepLink.optionId
    return ofOptions(optionId ? [optionId] : (sections.find((s) => s.id === sectionId)?.options ?? []).map((o) => o.id))
  }
  if (line.deepLink.type === 'event') {
    const eventId = line.deepLink.eventId
    const own = bookings.filter((b) => b.timeline_event_id === eventId && b.status !== 'cancelled')
    const source = events.find((e) => e.id === eventId)?.source_option_id
    const tied = expenses.filter((e) => own.some((b) => b.expense_id === e.id || (!!e.booking_id && e.booking_id === b.id)))
    return [...tied, ...(source ? ofOptions([source]) : [])]
  }
  return []
}

export interface StillPlanned {
  /** "About £150 more is planned". Null when there is nothing to add, or when it cannot be told. */
  text: string | null
  /** Some planned cost may already be among the logged expenses. */
  unsure: boolean
}

/** What is planned and neither bought nor tied to an expense. */
export function stillPlanned(model: YourCostModel, data: PlannedData): StillPlanned {
  const counted = model.lines.filter((l) => !l.notShared && l.low != null && l.high != null)
  const tied = new Map(counted.map((l) => [l.id, linkedTo(l, data)]))
  const accounted = new Set([...tied.values()].flat().map((e) => e.id))
  const loose = data.expenses.filter((e) => !accounted.has(e.id))
  const left = counted.filter((l) => l.certainty !== 'paid' && tied.get(l.id)!.length === 0)
  if (left.length === 0) return { text: null, unsure: false }
  const unsure = left.some((l) => {
    const category = categoryOf(l, data.events)
    return loose.some((e) => category === null || !e.category || e.category === 'other' || e.category === category)
  })
  if (unsure) return { text: null, unsure: true }
  const sum = (pick: (l: YourCostLine) => number) => fromMinorUnits(left.reduce((acc, l) => acc + toMinorUnits(pick(l), model.currency), 0), model.currency)
  return { text: `${about(sum((l) => l.low!), sum((l) => l.high!), model.currency)} more is planned`, unsure: false }
}

/** "About £716", or "About £700 – £900". */
function about(low: number, high: number, currency: string): string {
  return `About ${formatMoneyRange(low, high, currency, { estimate: true }).replace(/^≈/, '')}`
}

/** Before anything is logged. */
export const plannedFigure = (model: YourCostModel): string => `${about(model.totals.low, model.totals.high, model.currency)} for you`

/** Once something is logged. */
export const loggedFigure = (logged: number, currency: string): string => `${formatMoney(logged, currency, { mode: 'exact' })} so far`

export interface PayLineInput {
  /** From useMoneyPosition: the same words and figure as Money. */
  position: { kind: string; view: { headline: string; square: boolean; held?: { said: string; ask: string } | null; check?: string | null }; hasExpenses: boolean; hold?: string | null; /** What they may be asked (`payGate`). */ gate: PayGate }
  frozen: boolean
  /** No longer said on the line; lib/cost/onePosition.test.ts still passes them. */
  organisers?: string[]
  viewerOrganises?: boolean
}

export interface PayLine {
  text: string
  /** Money is owed: the line leads to Settle up. */
  owes: boolean
}

/** When to pay. The amount is never worked out here. */
export function payLine({ position, frozen }: PayLineInput): PayLine {
  const { kind, view, hasExpenses } = position
  // somebody who owes only because of money not yet confirmed is told what there is to confirm, never that they owe or can pay; the row leads to Money
  if (view.held) return { text: `${view.held.said}. ${view.held.ask}`, owes: false }
  if (!hasExpenses && (view.square || kind === 'settled')) return { text: 'Nothing to pay yet', owes: false }
  if (view.square) return { text: 'All square. Nothing to pay.', owes: false }
  if (kind === 'owe') {
    // on hold comes first: nothing is to be paid, whatever else there is to check
    if (position.hold) return { text: settleUpOnHoldText(view.headline.replace(/^You owe /, ''), position.hold), owes: true }
    // part of the figure is money they have not confirmed: that is checked first, and the row leads to Money
    if (view.check) return { text: withCounting(view.headline, view.check), owes: false }
    if (position.gate.kind !== 'pay') return { text: view.headline, owes: true }
    return { text: (frozen ? finalPayLine : payNowLine)(position.gate, view.headline), owes: true }
  }
  if (kind === 'owed') return { text: `${view.headline}. Nothing to pay.`, owes: false }
  return { text: view.headline, owes: kind !== 'sent_waiting' }
}
