/**
 * THE ONE GATE: what may this person be asked to pay on this trip, right now? Every screen, message, link and assistant answer that shows a pay ask,
 * a way to pay or to say one has paid, an invitation to settle up, a filled-in payment or a reminder asks here and nowhere else
 * (lib/money/payGate.rule.test.ts). It works nothing out a second way: the figures are `positions`, the held rule is `heldPayers`, the on-hold rule
 * is `holdingGroup` (./position), the rows are the frozen list's once frozen and else the fewest payments (./fewestPayments).
 * The mirror of src/lib/money/payGate.ts (the drift check compares them).
 */
import { minimizeTransactions } from './fewestPayments.ts'
import { fromMinorUnits, toMinorUnits } from './minorUnits.ts'
import { heldPayers, holdingGroup, positions, type PositionInput } from './position.ts'
import type { Hold } from './positionWords.ts'

export interface PayRow {
  to: string
  /** Minor units of `currency`. */
  minor: number
  currency: string
  /** The frozen list's row; null where no list names it. */
  listedId: string | null
}

declare const permit: unique symbol

/**
 * The gate's "yes". A button that pays, or says somebody has paid, takes one of these: it cannot be written by hand, only got from `payGate`.
 */
export type PayPermit = {
  kind: 'pay'
  rows: PayRow[]
  readonly [permit]: true
}

export type PayGate =
  /** Not everything has been read: nothing is asked and no amount to pay is said. `failed`: a read failed, so say so with "Try again". */
  | { kind: 'unknown'; failed: boolean }
  /** Nothing to pay. */
  | { kind: 'nothing' }
  /** They owe only because of money not yet confirmed: they are asked to confirm it. `senders`: whose payments, one for each. */
  | { kind: 'held'; senders: string[]; disputed: boolean }
  /** An unanswered "one or two?" could change what they pay. */
  | { kind: 'onHold'; hold: Hold; /** It is their own payment. */ own: boolean; /** Who can answer it. */ answeredBy: string }
  | PayPermit

/** May this person write down money they have already sent? Not while it cannot be told, nor while they are held or on hold. */
export type MayRecord = PayPermit | { kind: 'nothing' }
export const mayRecord = (gate: PayGate): gate is MayRecord => gate.kind === 'pay' || gate.kind === 'nothing'

export const UNKNOWN_PAY_GATE: PayGate = { kind: 'unknown', failed: false }

/** Is this row one the gate lets them pay? */
export const payRowTo = (gate: PayGate, to: string): PayRow | undefined => (gate.kind === 'pay' ? gate.rows.find((r) => r.to === to) : undefined)

interface Answers {
  held: Set<string>
  stands: Map<string, number>
  fewest: ReturnType<typeof minimizeTransactions>
}

/** The last sums for each list of expenses: a screen asks about several people from the same figures. */
const last = new WeakMap<object, { key: unknown[]; answers: Answers }>()

function answersFor(input: PositionInput): Answers {
  const key = [input.settlements, input.carryovers?.length ? input.carryovers : null, input.participantIds.join(' '), input.baseCurrency, !!input.frozen]
  const was = last.get(input.expenses)
  if (was && was.key.every((part, i) => part === key[i])) return was.answers
  const stands = positions(input)
  const people = [...stands].map(([userId, minor]) => ({ userId, name: userId, netBalance: fromMinorUnits(minor, input.baseCurrency) }))
  const answers = { held: heldPayers(input), stands, fewest: minimizeTransactions(people, fromMinorUnits(1, input.baseCurrency)) }
  last.set(input.expenses, { key, answers })
  return answers
}

function rowsOf(input: PositionInput, userId: string, { stands, fewest }: Answers): PayRow[] {
  const base = input.baseCurrency
  if (input.frozen) {
    const listed = input.settlements
      .filter((s) => s.status === 'suggested' && s.from_user_id === userId)
      .map((s) => ({ to: s.to_user_id, minor: toMinorUnits(Number(s.amount), s.currency || base), currency: s.currency || base, listedId: s.id }))
    // nothing listed and still owing (a finished trip): what is owed is said, to whom the fewest payments say
    if (listed.length > 0 || (stands.get(userId) ?? 0) >= 0) return listed
  }
  return fewest.filter((t) => t.from === userId).map((t) => ({ to: t.to, minor: toMinorUnits(t.amount, base), currency: base, listedId: null }))
}

/**
 * `input`: all of the trip's money (expenses, payments, the people, balances carried from other trips), or null until every part of it has been read.
 * `failed`: a part could not be read.
 */
export function payGate(input: PositionInput | null | undefined, userId: string | null | undefined, failed = false): PayGate {
  if (!input || !userId) return { kind: 'unknown', failed }
  const answers = answersFor(input)
  if (answers.held.has(userId)) {
    const waiting = input.settlements.filter((s) => s.to_user_id === userId && s.status === 'marked_paid')
    return { kind: 'held', senders: waiting.map((s) => s.from_user_id), disputed: waiting.length > 0 && waiting.every((s) => !!s.receipt_disputed_at) }
  }
  const rows = rowsOf(input, userId, answers)
  if (rows.length === 0) return { kind: 'nothing' }
  const group = holdingGroup(input, userId)
  if (group) {
    const hold: Hold = {
      count: group.rows.length,
      minor: toMinorUnits(group.amount, group.currency),
      currency: group.currency,
      from: group.from,
      to: group.to,
      disputed: group.rows.some((r) => r.status === 'marked_paid' && !!r.receipt_disputed_at),
    }
    return { kind: 'onHold', hold, own: group.from === userId, answeredBy: group.to }
  }
  return { kind: 'pay', rows } as PayPermit
}

/** Everybody the money names, each with their gate: what the to-do engine takes. */
export function payGates(input: PositionInput): Record<string, PayGate> {
  const ids = new Set([...input.participantIds, ...answersFor(input).stands.keys(), ...input.settlements.map((s) => s.from_user_id)])
  return Object.fromEntries([...ids].map((id) => [id, payGate(input, id)]))
}
