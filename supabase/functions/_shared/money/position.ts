/**
 * MANUAL MIRROR of src/lib/money/position.ts (Deno edge functions cannot import from src/).
 * Keep the code identical; only import specifiers and comments may differ.
 * Enforced by scripts/check-contract-drift.mjs (FILE_PAIRS).
 */
/**
 * Where a person stands (review 115 section 1.1), one rule for every screen, message and assistant answer that says "owe" or "owed":
 * the ledger balance (expenses, received payments, money carried over) + every payment they sent that is still waiting - every payment sent
 * to them that is still waiting. In both directions, whether or not the receiver says it has not arrived; the trip's currency only; two
 * payments that look like the same one count once. No other file may add or subtract a waiting payment itself.
 */
import { computeBalances, settleFrozenDrift, withMoneyParticipants } from './balances.ts'
import { toMinorUnits } from './minorUnits.ts'
import { minimizeTransactions } from './fewestPayments.ts'
import type { ExpenseWithDetails } from './balanceTypes.ts'
import type { Settlement, SettlementCarryover } from './balanceTypes.ts'

export interface DuplicatePaymentGroup {
  key: string
  from: string
  to: string
  amount: number
  currency: string
  /** Oldest first (by created_at, then id). Always at least two rows. */
  rows: Settlement[]
}

/** Two rows count as the same payment only if created within this window (mirrors remove_duplicate_settlement). */
export const DUPLICATE_WINDOW_MS = 24 * 60 * 60 * 1000

/** True when two rows were created within 24h of each other (rows with no timestamp are assumed close). */
export function withinDuplicateWindow(a: Pick<Settlement, 'created_at'>, b: Pick<Settlement, 'created_at'>): boolean {
  if (!a.created_at || !b.created_at) return true
  return Math.abs(new Date(a.created_at).getTime() - new Date(b.created_at).getTime()) < DUPLICATE_WINDOW_MS
}

/**
 * Detection for payments recorded twice: two or more NON-suggested settlement
 * rows (marked_paid or confirmed) between the same pair with the same amount
 * and currency, each created within 24 hours of the previous one. It is only a
 * hint, since two genuine identical payments are possible, so nothing removes
 * one automatically. Suggested rows are ignored (they are proposals, and a
 * refreeze replaces them). Rows further apart than 24h are separate payments.
 */
export function findDuplicatePayments(settlements: Settlement[], baseCurrency: string): DuplicatePaymentGroup[] {
  const groups = new Map<string, DuplicatePaymentGroup>()
  for (const s of settlements) {
    if (s.status === 'suggested') continue
    const currency = s.currency ?? baseCurrency
    const key = `${s.from_user_id}:${s.to_user_id}:${toMinorUnits(s.amount, currency)}:${currency}`
    const g = groups.get(key)
    if (g) g.rows.push(s)
    else groups.set(key, { key, from: s.from_user_id, to: s.to_user_id, amount: s.amount, currency, rows: [s] })
  }
  const out: DuplicatePaymentGroup[] = []
  for (const g of groups.values()) {
    if (g.rows.length < 2) continue
    const sorted = [...g.rows].sort((a, b) => (a.created_at ?? '').localeCompare(b.created_at ?? '') || a.id.localeCompare(b.id))
    let cluster: Settlement[] = []
    const flush = () => {
      if (cluster.length > 1) out.push({ ...g, key: `${g.key}:${cluster[0].id}`, rows: cluster })
      cluster = []
    }
    for (const r of sorted) {
      const prev = cluster[cluster.length - 1]
      if (prev && !withinDuplicateWindow(prev, r)) flush()
      cluster.push(r)
    }
    flush()
  }
  return out
}

/** How many payments of a look-alike group the sums count: each one confirmed, or one of them while none is (`countWaiting`). */
export const countedOfGroup = (g: DuplicatePaymentGroup): number => g.rows.filter((r) => r.status === 'confirmed').length || 1

/**
 * The payments as the sums count them: a waiting ('marked_paid') payment in the trip's currency is turned into a received one, and a look-alike
 * pair is counted once (none at all when a received row of the pair is already in the ledger). The returned rows are for the maths only, never
 * written back.
 */
export function countWaiting(settlements: Settlement[], baseCurrency: string): Settlement[] {
  const notCounted = new Set<string>()
  for (const g of findDuplicatePayments(settlements, baseCurrency)) {
    const hasConfirmed = g.rows.some((r) => r.status === 'confirmed')
    g.rows.forEach((r, i) => {
      if (r.status === 'marked_paid' && (hasConfirmed || i > 0)) notCounted.add(r.id)
    })
  }
  return settlements.map((s) =>
    s.status === 'marked_paid' && !notCounted.has(s.id) && (s.currency ?? baseCurrency) === baseCurrency ? { ...s, status: 'confirmed' } : s
  )
}

export interface PositionInput {
  expenses: ExpenseWithDetails[]
  settlements: Settlement[]
  participantIds: string[]
  baseCurrency: string
  carryovers?: SettlementCarryover[]
  /** The trip's balances are frozen: a few minor units of old rounding are "settled". Applied last. */
  frozen?: boolean
}

/** Each person's position in minor units: below zero = they owe, above = they are owed. Sums to zero. */
export function positions({ expenses, settlements, participantIds, baseCurrency, carryovers = [], frozen = false }: PositionInput): Map<string, number> {
  const counted = countWaiting(settlements, baseCurrency)
  const ids = withMoneyParticipants(participantIds, expenses, counted, baseCurrency, carryovers)
  const raw = computeBalances(expenses, counted, ids, baseCurrency, carryovers).balances
  const balances = frozen ? settleFrozenDrift(raw, expenses, counted, baseCurrency) : raw
  return new Map(balances.map((b) => [b.userId, b.netBalanceMinor]))
}

/** Each person's pay rows in the fewest-payments list made from these positions: "to whom: how much", as one comparable string. */
function payRows(stands: Map<string, number>): Map<string, string> {
  const list = minimizeTransactions([...stands].map(([userId, netBalance]) => ({ userId, name: userId, netBalance })), 1)
  const by = new Map<string, string[]>()
  for (const t of list) by.set(t.from, [...(by.get(t.from) ?? []), `${t.to}:${t.amount}`])
  return new Map([...by].map(([id, rows]) => [id, rows.sort().join(' ')]))
}

/**
 * For everybody whose pay-ask is on hold, the open question that holds it: the one with the most payments, then the one they answer, then their own.
 *
 * On hold means: the answer to an unanswered look-alike question could change what THAT person is asked to pay, the amount or to whom. So each open
 * group is tried every way it can be answered (more of it arrived than is counted now, up to all of it), one group at a time with the others as they
 * are counted now, and whoever's rows come out different is held. That includes somebody who made none of them (the person they pay may turn out to be
 * owed less), and leaves out everybody whose rows cannot move.
 *
 * After a freeze the listed payments stand as listed, so only a payer's own look-alikes hold theirs.
 */
function holds(input: PositionInput): Map<string, DuplicatePaymentGroup> {
  const { settlements, baseCurrency } = input
  const held = new Map<string, DuplicatePaymentGroup>()
  const rank = (id: string, g: DuplicatePaymentGroup) => g.rows.length * 4 + (g.to === id ? 2 : g.from === id ? 1 : 0)
  const hold = (id: string, g: DuplicatePaymentGroup) => {
    const was = held.get(id)
    if (!was || rank(id, g) > rank(id, was)) held.set(id, g)
  }
  const open = findDuplicatePayments(settlements, baseCurrency).filter((g) => g.rows.some((r) => r.status === 'marked_paid'))
  if (open.length === 0) return held
  if (input.frozen) {
    for (const g of open) hold(g.from, g)
    return held
  }
  const now = payRows(positions(input))
  for (const g of open) {
    const waiting = g.rows.filter((r) => r.status === 'marked_paid').map((r) => r.id)
    const confirmed = g.rows.length - waiting.length
    for (let count = countedOfGroup(g) + 1; count <= g.rows.length; count++) {
      const arrived = new Set(waiting.slice(0, count - confirmed))
      // "this many arrived": those are received, and the rest of the group were never payments
      const answered = settlements.flatMap((s) => (!waiting.includes(s.id) ? [s] : arrived.has(s.id) ? [{ ...s, status: 'confirmed' }] : []))
      const then = payRows(positions({ ...input, settlements: answered }))
      for (const id of new Set([...now.keys(), ...then.keys()])) if (now.get(id) !== then.get(id)) hold(id, g)
    }
  }
  return held
}

/** The last answer for each list of expenses: every screen asks about several people from the same figures. */
const lastHolds = new WeakMap<object, { key: unknown[]; held: Map<string, DuplicatePaymentGroup> }>()

/**
 * The open question that has this person's pay-ask on hold (`holds`), or null. Screens and messages do not ask this: they ask `payGate` (./payGate),
 * which is the one place that decides what anybody may be asked.
 */
export function holdingGroup(input: PositionInput, userId: string): DuplicatePaymentGroup | null {
  const key = [input.settlements, input.carryovers?.length ? input.carryovers : null, input.participantIds.join(' '), input.baseCurrency, !!input.frozen]
  let last = lastHolds.get(input.expenses)
  if (!last || last.key.some((part, i) => part !== key[i])) lastHolds.set(input.expenses, (last = { key, held: holds(input) }))
  return last.held.get(userId) ?? null
}

/** How many payments look the same in the question that holds this person's pay-ask; 0 = not on hold. */
export const payOnHold = (input: PositionInput, userId: string): number => holdingGroup(input, userId)?.rows.length ?? 0

/**
 * For each person who owes anything, the most of it that may be carried to another trip, in minor units: the smaller of what they owe by the position and
 * what they would owe with the waiting payments made TO them left out, everything else counted as the position counts it (their own sent payments
 * included); never below zero. So money somebody else says they sent them, not yet confirmed, is never turned into a debt on another trip. The database's
 * twin is _carry_owed_minor (the carry-over guard); shared cases in supabase/functions/_shared/money/heldCases.json.
 */
export function carryableDebts(input: PositionInput): Map<string, number> {
  const most = new Map<string, number>()
  for (const [id, minor] of positions(input)) {
    if (minor >= 0) continue
    const without = input.settlements.filter((s) => !(s.status === 'marked_paid' && s.to_user_id === id))
    const before = without.length < input.settlements.length ? (positions({ ...input, settlements: without }).get(id) ?? 0) : minor
    most.set(id, Math.max(0, Math.min(-minor, -before)))
  }
  return most
}

/**
 * The people who owe anything only because of money somebody else says they sent them, not yet confirmed (review 143 item 2, corrected by money review
 * S1): below zero now, and not below zero with the waiting payments made TO them left out, that is, nothing of what they owe could be carried. NOTHING is
 * offered to, or asked of, one of them anywhere: Settle up, Today, the to-dos, reminder emails and the assistant all ask this, and the database's twin is
 * my_pay_held. A debt that stands without that money is asked for as usual, in full (141 M1).
 */
export function heldPayers(input: PositionInput): Set<string> {
  return new Set([...carryableDebts(input)].filter(([, most]) => most === 0).map(([id]) => id))
}

/** The payments somebody says they sent `userId` that are not confirmed and that the figure counts (a look-alike pair once), in the trip's currency. */
export function receivedWaiting<S extends { to_user_id: string; status: string | null }>(settlements: ReadonlyArray<S>, userId: string, baseCurrency: string): S[] {
  // (the to-do engine's rows carry fewer columns than a full one; the count reads none of the missing ones)
  const counted = countWaiting([...settlements] as unknown as Settlement[], baseCurrency)
  return settlements.filter((s, i) => s.to_user_id === userId && counted[i]!.status !== s.status)
}

/** When the frozen list was made: its rows are made together, so it is the latest of those still to be paid. Null where nothing is listed to be paid. */
function listMadeAt(settlements: ReadonlyArray<{ status: string | null; created_at?: string | null }>): number | null {
  const listed = settlements.filter((s) => s.status === 'suggested' && s.created_at).map((s) => Date.parse(s.created_at!))
  return listed.length === 0 ? null : Math.max(...listed)
}

/**
 * The waiting payments to `userId` that were sent before the frozen list was made, so the listed amounts were computed with them in (as the position
 * counts them, one answered "it hasn't arrived" included): a listed amount says it is counting exactly these.
 */
export function receivedListed<S extends { to_user_id: string; status: string | null; created_at?: string | null }>(settlements: ReadonlyArray<S>, userId: string, baseCurrency: string): S[] {
  const listedAt = listMadeAt(settlements)
  if (listedAt === null) return []
  return receivedWaiting(settlements, userId, baseCurrency).filter((s) => !!s.created_at && Date.parse(s.created_at) < listedAt)
}

/**
 * The waiting payments to `userId` that came after the frozen list was made, so that no listed amount takes them into account. Empty where nothing
 * is listed to be paid, and without what the person has answered "it hasn't arrived" about.
 */
export function receivedUnlisted<S extends { to_user_id: string; status: string | null; created_at?: string | null; receipt_disputed_at?: string | null }>(settlements: ReadonlyArray<S>, userId: string, baseCurrency: string): S[] {
  const listedAt = listMadeAt(settlements)
  if (listedAt === null) return []
  return receivedWaiting(settlements, userId, baseCurrency).filter((s) => !s.receipt_disputed_at && !!s.created_at && Date.parse(s.created_at) > listedAt)
}
