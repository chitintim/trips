/**
 * What must be said before a save is made: what somebody else has done since the form opened, and what the save will change for other people, worked out
 * against what is stored NOW (never the copy the form opened with). Pure: the component feeds it two reads, the pglite test the same from the database.
 */
import { toMinorUnits, fromMinorUnits } from '../../../lib/money'
import { convertToBaseMinor, planShares } from '../../../lib/money/ledger'
import { formatMoney, formatMoneyMinor } from '../lib/formatMoney'
import { receiptEffects, receiptClaimParts, type PersonChange, type TripPerson } from '../itemized/receiptEffects'
import type { ItemizedSaveLine } from '../itemized/itemizedState'
import type { ExpenseWithDetails } from '../../../lib/queries/useExpenses'
import type { Owed, OwedRow } from './OwedList'
import { plainName } from './plainName'
import { currencyWords } from './readCurrency'

/** A saved expense as it stands at one moment. */
export interface Snapshot {
  expense: ExpenseWithDetails
  /** Everyone with a record on the trip. */
  people: TripPerson[]
  /** Who has said "That's everything", and who "I wasn't there". */
  done: string[]
  notThere: string[]
}

type NameOf = (userId: string) => string

const listed = (names: string[]) => (names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`)
const theirs = (names: string[]) => (names.length === 1 ? `${names[0]}'s share` : `${listed(names.map((n) => `${n}'s`))} shares`)
const sorted = (v: string[] | null | undefined) => JSON.stringify([...(v ?? [])].sort())

/** What the expense itself says: a difference here was typed by somebody else, and saving over it would undo it. */
function content(e: ExpenseWithDetails) {
  return JSON.stringify([
    Number(e.amount), e.currency, e.paid_by, e.description, e.payment_date, e.category, e.vendor_name ?? null, e.participant_ids === null ? null : sorted(e.participant_ids),
    [...(e.line_items ?? [])].sort((a, b) => a.line_number - b.line_number).map((l) => [l.id, l.name_original, Number(l.quantity), Number(l.subtotal), Number(l.total_amount)]),
    [...(e.splits ?? [])].map((s) => [s.user_id, Number(s.amount)]).sort(),
  ])
}

export const CHANGED_UNDERNEATH = 'Someone else changed this expense while you were editing. Close it and open it again to see their change.'
export const CHANGED_WHILE_DECIDING = 'Something on this receipt changed a moment ago. Press Save again to see what it changes now.'
export const GONE = 'This expense has been deleted since you opened it.'

/** What other people did since the form opened, in words; `blocked` when the save must not be made at all. */
export function changedSince(opened: Snapshot, now: Snapshot | null, me: string, nameOf: NameOf): { blocked: string | null; notices: string[] } {
  if (!now) return { blocked: GONE, notices: [] }
  if (content(opened.expense) !== content(now.expense)) return { blocked: CHANGED_UNDERNEATH, notices: [] }
  const notices: string[] = []
  const held = (s: Snapshot, pick: (c: ExpenseWithDetails['claims'][number]) => number) => {
    const out = new Map<string, number>()
    for (const c of s.expense.claims ?? []) out.set(`${c.user_id}|${c.line_item_id}`, pick(c))
    return out
  }
  const own = (c: ExpenseWithDetails['claims'][number]) => Math.round((Number(c.quantity_claimed) - Number(c.leftover_quantity ?? 0)) * 100)
  const spare = (c: ExpenseWithDetails['claims'][number]) => Math.round(Number(c.leftover_amount ?? 0) * 100) + Math.round(Number(c.leftover_quantity ?? 0) * 100)
  const before = held(opened, own)
  const after = held(now, own)
  const more = new Set<string>()
  const less = new Set<string>()
  for (const key of new Set([...before.keys(), ...after.keys()])) {
    const d = (after.get(key) ?? 0) - (before.get(key) ?? 0)
    if (d > 0) more.add(key.split('|')[0])
    if (d < 0) less.add(key.split('|')[0])
  }
  const others = (ids: Iterable<string>) => [...ids].filter((id) => id !== me)
  for (const id of others(more)) notices.push(`${nameOf(id)} claimed an item while you were editing.`)
  for (const id of others([...less].filter((x) => !more.has(x)))) notices.push(`${nameOf(id)} took a claim off while you were editing.`)
  const sum = (s: Snapshot) => JSON.stringify([...held(s, spare)].filter(([, v]) => v > 0).sort())
  if (sum(opened) !== sum(now)) notices.push('The leftovers were shared out again while you were editing.')
  for (const id of others(now.done.filter((x) => !opened.done.includes(x)))) notices.push(`${nameOf(id)} said "That's everything" while you were editing.`)
  for (const id of others(now.notThere.filter((x) => !opened.notThere.includes(x)))) notices.push(`${nameOf(id)} said they weren't there while you were editing.`)
  const active = (s: Snapshot) => s.people.filter((p) => p.active !== false).map((p) => p.user_id)
  const left = active(opened).filter((id) => !active(now).includes(id))
  for (const id of others(left)) notices.push(`${nameOf(id)} left the trip while you were editing.`)
  const wholeTable = (s: Snapshot) => sorted((s.expense.line_items ?? []).filter((l) => l.shared_by_all).map((l) => l.id))
  if (wholeTable(opened) !== wholeTable(now)) notices.push('Which items the whole table shares was changed while you were editing.')
  return { blocked: null, notices }
}

/** The sentence about other people's money on a receipt, or null when nothing changes for anybody else. */
export function changesText(changes: PersonChange[], currency: string, nameOf: NameOf): string | null {
  if (changes.length === 0) return null
  const who = (pick: (c: PersonChange) => boolean) => changes.filter(pick).map((c) => nameOf(c.userId))
  const parts: string[] = []
  const leftovers = who((c) => c.leftovers)
  if (leftovers.length) parts.push(`${theirs(leftovers)} of the leftovers will be reset.`)
  const table = who((c) => c.table)
  if (table.length) parts.push(`Items shared by the whole table will be split again: ${theirs(table)} ${table.length === 1 ? 'changes' : 'change'}.`)
  const money = changes.filter((c) => c.before !== c.after)
  if (money.length) parts.push(`What they owe on this: ${money.map((c) => `${nameOf(c.userId)} ${formatMoneyMinor(c.before, currency)} becomes ${formatMoneyMinor(c.after, currency)}`).join(', ')}.`)
  return parts.length ? parts.join(' ') : null
}

/** Amounts in the trip's own currency, where the expense has a rate: null when the rate does not move. */
export function rateText(input: {
  owed: Array<{ userId: string; before: number; after: number }>
  currency: string
  baseCurrency: string
  oldRate: number | null | undefined
  newRate: number | null | undefined
  nameOf: NameOf
}): string | null {
  const { owed, currency, baseCurrency, oldRate, newRate, nameOf } = input
  if (currency === baseCurrency || !oldRate || !newRate || Number(oldRate) === Number(newRate)) return null
  const base = (minor: number, rate: number) => toMinorUnits(fromMinorUnits(minor, currency) * rate, baseCurrency)
  const moved = owed.map((o) => ({ ...o, was: base(o.before, Number(oldRate)), is: base(o.after, Number(newRate)) })).filter((o) => o.was !== o.is)
  if (moved.length === 0) return null
  return `The exchange rate changes, so what people owe in ${baseCurrency} changes: ${moved.map((o) => `${nameOf(o.userId)} ${formatMoneyMinor(o.was, baseCurrency)} becomes ${formatMoneyMinor(o.is, baseCurrency)}`).join(', ')}.`
}

export interface ReceiptWrite {
  /** The header about to be written. */
  header: { currency: string; paid_by: string; participant_ids?: string[] | null; fx_rate?: number | null }
  lines: ItemizedSaveLine[]
}

export interface Check {
  blocked: string | null
  notices: string[]
  changes: PersonChange[]
  /** What the dialog says beyond the server's own answer: the notices, then what changes for others. */
  text: string | null
  /** What everybody but the person saving should owe on this afterwards. */
  expected: Record<string, number>
  /** The same, to be shown as a list. */
  owed?: Owed
  /** `updated_at` of what this was worked out from (claims, answers and shared leftovers move it). */
  at?: string
}

const owedBy = (e: ExpenseWithDetails) => {
  const out: Record<string, number> = {}
  for (const c of e.claims ?? []) out[c.user_id] = (out[c.user_id] ?? 0) + toMinorUnits(Number(c.amount_owed), e.currency)
  return out
}

/** Everything to be said before an itemised save of a saved expense. */
export function checkReceiptSave(input: {
  opened: Snapshot
  now: Snapshot | null
  write: ReceiptWrite
  me: string
  baseCurrency: string
  confirmationEnabled: boolean
  nameOf: NameOf
}): Check {
  const { opened, now, write, me, nameOf } = input
  // In lists and sentences here, names are without emoji.
  const plain = (id: string) => plainName(nameOf(id))
  const since = changedSince(opened, now, me, plain)
  if (since.blocked || !now) return { blocked: since.blocked ?? GONE, notices: [], changes: [], text: null, expected: {} }
  const e = now.expense
  // Somebody who has left is kept where they already are; nobody who has left is newly put on.
  const active = now.people.filter((p) => p.active !== false).map((p) => p.user_id)
  const already = [...(e.participant_ids ?? []), ...(e.splits ?? []).map((s) => s.user_id), ...(e.claims ?? []).map((c) => c.user_id)]
  const newly = (write.header.participant_ids ?? []).filter((id) => !active.includes(id) && !already.includes(id))
  if (newly.length) return { blocked: `${listed(newly.map(nameOf))} left the trip while you were editing. Untick them to save.`, notices: [], changes: [], text: null, expected: {} }
  if ((e.line_items ?? []).length === 0) return { blocked: null, notices: since.notices, changes: [], text: since.notices.join(' ') || null, expected: {} }
  const saving: Parameters<typeof receiptEffects>[0] = {
    lines: e.line_items,
    claims: e.claims,
    currency: e.currency,
    paidBy: e.paid_by,
    people: e.participant_ids,
    trip: now.people,
    confirmationEnabled: input.confirmationEnabled,
    notThere: now.notThere,
    next: {
      currency: write.header.currency,
      paidBy: write.header.paid_by,
      people: write.header.participant_ids === undefined ? 'keep' : write.header.participant_ids,
      lines: write.lines,
    },
  }
  const everyone = receiptEffects(saving)
  const changes = everyone.filter((c) => c.userId !== me)
  const expected = owedBy(e)
  delete expected[me]
  for (const c of changes) expected[c.userId] = c.after
  const rate = rateText({
    owed: Object.entries(expected).map(([userId, after]) => ({ userId, before: owedBy(e)[userId] ?? 0, after })),
    currency: write.header.currency,
    baseCurrency: input.baseCurrency,
    oldRate: e.fx_rate,
    newRate: write.header.fx_rate === undefined ? e.fx_rate : write.header.fx_rate,
    nameOf,
  })
  const text = [...since.notices, changesText(changes, write.header.currency, nameOf), rate].filter(Boolean).join(' ')
  const [currency, was] = [write.header.currency, toMinorUnits(Number(e.amount), e.currency)]
  const total = write.lines.reduce((sum, l) => sum + toMinorUnits(l.total_amount, currency), 0)
  const newRate = write.header.fx_rate === undefined ? e.fx_rate : write.header.fx_rate
  const parts = receiptClaimParts(saving)
  const rows = owedList({
    people: now.people,
    payer: write.header.paid_by,
    nameOf,
    currency,
    baseCurrency: input.baseCurrency,
    oldRate: e.fx_rate,
    newRate,
    // In the trip's currency a receipt is counted claim by claim.
    amounts: Object.entries(expected).map(([userId, after]) => {
      const inBase = (list: number[] | undefined, from: string, rate: number | null | undefined) =>
        from === input.baseCurrency || !rate ? undefined : (list ?? []).reduce((sum, part) => sum + convertToBaseMinor(part, from, input.baseCurrency, rate), 0)
      return { userId, was: owedBy(e)[userId] ?? 0, now: after, wasBase: inBase(parts.before.get(userId), e.currency, e.fx_rate), nowBase: inBase(parts.after.get(userId), currency, newRate) }
    }),
  })
  const names = (pick: (c: PersonChange) => boolean) => changes.filter(pick).map((c) => plain(c.userId))
  const leftovers = names((c) => c.leftovers)
  const table = names((c) => c.table).length > 0
  const rateMoves = currency !== input.baseCurrency && !!e.fx_rate && !!newRate && Number(e.fx_rate) !== Number(newRate)
  const money = rows.length > 0 || leftovers.length > 0 || table || rateMoves
  const summary = money
    ? summaryLines({ was, wasCurrency: e.currency, now: total, currency, sharesMoved: changes.length > 0, rateMoves, payer: write.header.paid_by !== e.paid_by ? { from: plain(e.paid_by), to: plain(write.header.paid_by) } : undefined })
    : []
  const mine = everyone.find((c) => c.userId === me && c.before !== c.after)
  const notes = [
    mine ? ownShareNote(formatMoneyMinor(mine.before, e.currency), formatMoneyMinor(mine.after, currency)) : null,
    rateMoves && !summary.some((s) => s.includes('exchange rate')) ? RATE_CHANGES : null,
    leftovers.length ? `${theirs(leftovers)} of the leftovers will be taken off.` : null,
    table ? 'Items shared by the whole table will be split again.' : null,
    ...since.notices,
  ].filter((n): n is string => !!n)
  return { blocked: null, notices: since.notices, changes, text: text || null, owed: { summary, rows, notes, money }, expected, at: e.updated_at }
}

export const RATE_CHANGES = 'The exchange rate changes.'
export const ownShareNote = (was: string, now: string) => `Your own share goes from ${was} to ${now}.`

/** What happens to the expense itself, before anybody's share: at most two lines. */
export function summaryLines(input: {
  was: number
  wasCurrency: string
  now: number
  currency: string
  sharesMoved: boolean
  rateMoves: boolean
  /** Who paid, where that changes. */
  payer?: { from: string; to: string }
}): string[] {
  const { was, wasCurrency, now, currency, sharesMoved, rateMoves, payer } = input
  const after = formatMoneyMinor(now, currency)
  const before = formatMoneyMinor(was, wasCurrency)
  if (wasCurrency === currency && was === now && rateMoves && !sharesMoved && !payer) return [`The total stays ${after}. The exchange rate changes.`]
  const total =
    wasCurrency !== currency ? `The expense goes from ${before} to ${after}.` : was !== now ? `The total goes from ${before} to ${after}.` : `The total stays ${after}. How it is shared changes.`
  if (payer) return [total, `${payer.to} paid, not ${payer.from}.`]
  return rateMoves ? [total, 'The exchange rate changes too.'] : [total]
}

/**
 * A plain split in the trip's currency as the ledger counts it: the total converted once and shared out by largest remainder over the own-currency shares.
 * Null where there is no rate.
 */
export function plainBases(input: { total: number; splits: Array<{ userId: string; minor: number }>; payer: string; currency: string; base: string; rate: number | null | undefined }): Map<string, number> | null {
  const { total, splits, payer, currency, base, rate } = input
  if (currency !== base && !rate) return null
  const inBase = currency === base ? total : convertToBaseMinor(total, currency, base, rate!)
  return planShares(inBase, splits.map((s) => ({ userId: s.userId, amountSrcMinor: s.minor })), payer)
}

/** One row per person whose figure moves: in the trip's currency where there is a rate, with the expense's own beside it. Amounts are minor units. */
export function owedList(input: {
  /** `wasBase` / `nowBase`: the same in the trip's currency, as the ledger counts it for this kind of split. */
  amounts: Array<{ userId: string; was: number; now: number; wasBase?: number; nowBase?: number }>
  people: TripPerson[]
  payer: string
  nameOf: NameOf
  currency: string
  wasCurrency?: string
  baseCurrency: string
  oldRate?: number | null
  newRate?: number | null
}): OwedRow[] {
  const { amounts, people, payer, nameOf, currency, baseCurrency, oldRate, newRate } = input
  const wasCurrency = input.wasCurrency ?? currency
  const rows: OwedRow[] = []
  for (const a of amounts) {
    const row = { userId: a.userId, name: plainName(nameOf(a.userId)), paid: a.userId === payer, left: people.some((p) => p.user_id === a.userId && p.active === false) }
    const own = { was: formatMoneyMinor(a.was, wasCurrency), now: formatMoneyMinor(a.now, currency) }
    const inTrip = (minor: number, from: string, rate: number | null | undefined) => (from === baseCurrency ? minor : rate ? convertToBaseMinor(minor, from, baseCurrency, rate) : null)
    const was = a.wasBase ?? inTrip(a.was, wasCurrency, oldRate)
    const is = a.nowBase ?? inTrip(a.now, currency, newRate)
    const moved = a.was !== a.now || (wasCurrency !== currency && a.now !== 0)
    if (currency === baseCurrency || was === null || is === null) {
      if (moved) rows.push({ ...row, ...own })
    } else if (moved || was !== is) {
      const also = !moved ? `Still ${own.now} on the expense` : wasCurrency !== currency ? `On the expense: was ${own.was}, now ${own.now}` : `In ${currencyWords(currency)}: was ${own.was}, now ${own.now}`
      rows.push({ ...row, was: formatMoneyMinor(was, baseCurrency), now: formatMoneyMinor(is, baseCurrency), also })
    }
  }
  return rows
}

/** Claims the database cleared that nobody was told about: made between the check and the write. */
export function clearedUnsaid(said: Check['changes'], cleared: string[], me: string, nameOf: NameOf): string | null {
  const unsaid = cleared.filter((id) => id !== me && !said.some((c) => c.userId === id && c.cleared))
  return unsaid.length ? `Somebody else changed this receipt as you saved. What ${listed(unsaid.map(nameOf))} had on it was cleared; ask them to say again.` : null
}

/** After the save: who does not owe what was said (somebody acted between the check and the write), in words; null when all is as said. */
export function differsFromSaid(expected: Record<string, number>, saved: Snapshot, me: string, nameOf: NameOf): string | null {
  const now = owedBy(saved.expense)
  const off = [...new Set([...Object.keys(expected), ...Object.keys(now)])].filter((id) => id !== me && (now[id] ?? 0) !== (expected[id] ?? 0))
  if (off.length === 0) return null
  const c = saved.expense.currency
  return `Somebody else changed this receipt as you saved. ${off.map((id) => `${nameOf(id)} now owes ${formatMoneyMinor(now[id] ?? 0, c)}, not ${formatMoneyMinor(expected[id] ?? 0, c)}`).join('; ')}.`
}

/** A saved split about to be written again: what changes for others, in the expense's currency and, where the rate moves, the trip's. */
export function checkSplitSave(input: {
  before: Array<{ user_id: string; amount: number; base_currency_amount?: number | null }>
  after: Array<{ user_id: string; amount: number; base_currency_amount?: number | null }>
  me: string
  wasCurrency: string
  currency: string
  baseCurrency: string
  /** The stored rate and the one the save writes. */
  oldRate?: number | null
  newRate?: number | null
  nameOf: NameOf
}): string | null {
  const { before, after, me, wasCurrency, currency, baseCurrency, oldRate, newRate, nameOf } = input
  const ids = [...new Set([...before, ...after].map((s) => s.user_id))].filter((id) => id !== me)
  const find = (list: typeof before, id: string) => list.find((s) => s.user_id === id)
  const amount = (list: typeof before, id: string) => Number(find(list, id)?.amount ?? 0)
  const moved = ids.filter((id) => amount(before, id) !== amount(after, id) || (wasCurrency !== currency && amount(after, id) !== 0))
  const parts: string[] = []
  if (moved.length) parts.push(`What others owe on this changes: ${moved.map((id) => `${nameOf(id)} ${formatMoney(amount(before, id), wasCurrency)} becomes ${formatMoney(amount(after, id), currency)}`).join(', ')}.`)
  if (currency !== baseCurrency) {
    // Balances convert each share at the expense's rate, so that is what is compared (a stored base figure only where there is no rate).
    const base = (list: typeof before, id: string, cur: string, rate: number | null | undefined) => {
      if (rate) return fromMinorUnits(convertToBaseMinor(toMinorUnits(amount(list, id), cur), cur, baseCurrency, rate), baseCurrency)
      const stored = find(list, id)?.base_currency_amount
      return stored == null ? null : Number(stored)
    }
    const moves = ids
      .map((id) => ({ id, was: base(before, id, wasCurrency, oldRate), is: base(after, id, currency, newRate) }))
      .filter((m) => m.was !== null && m.is !== null && m.was !== m.is)
    if (moves.length) parts.push(`${oldRate && newRate && Number(oldRate) !== Number(newRate) ? 'The exchange rate changes. ' : ''}In ${baseCurrency}: ${moves.map((m) => `${nameOf(m.id)} ${formatMoney(m.was!, baseCurrency)} becomes ${formatMoney(m.is!, baseCurrency)}`).join(', ')}.`)
  }
  return parts.length ? parts.join(' ') : null
}
