/** What a save changes for OTHER people, in words: said before the save, with one confirm (see itemized/receiptEffects.ts). */
import { supabase } from '../../../lib/supabase'
import { formatMoney, formatMoneyMinor } from '../lib/formatMoney'
import { receiptEffects, type PersonChange, type TripPerson } from '../itemized/receiptEffects'
import type { ItemizedSaveLine } from '../itemized/itemizedState'
import type { ExpenseWithDetails } from '../../../lib/queries/useExpenses'

const listed = (names: string[]) => (names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`)
const theirs = (names: string[]) => (names.length === 1 ? `${names[0]}'s share` : `${listed(names.map((n) => `${n}'s`))} shares`)

/** Who said "I wasn't there" on a receipt. Unread (offline, say): nobody, which can only make the warning name somebody it need not. */
export async function fetchNotThere(expenseId: string): Promise<string[]> {
  try {
    const { data } = await supabase.from('expense_claim_responses').select('user_id, response').eq('expense_id', expenseId)
    return (data ?? []).filter((r) => r.response === 'not_there').map((r) => r.user_id)
  } catch {
    return []
  }
}

/** The sentence about other people's money, or null when nothing changes for anybody else. */
export function changesText(changes: PersonChange[], currency: string, nameOf: (id: string) => string): string | null {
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

export function receiptChanges(input: {
  expense: ExpenseWithDetails
  /** The header about to be written. */
  next: { currency: string; paid_by: string; participant_ids?: string[] | null }
  lines: ItemizedSaveLine[]
  trip: TripPerson[]
  confirmationEnabled: boolean
  notThere: string[]
  me: string
  nameOf: (id: string) => string
}): { changes: PersonChange[]; text: string | null } {
  const { expense, next, lines } = input
  const changes = receiptEffects({
    lines: expense.line_items,
    claims: expense.claims,
    currency: expense.currency,
    paidBy: expense.paid_by,
    people: expense.participant_ids,
    trip: input.trip,
    confirmationEnabled: input.confirmationEnabled,
    notThere: input.notThere,
    next: { currency: next.currency, paidBy: next.paid_by, people: next.participant_ids === undefined ? 'keep' : next.participant_ids, lines },
  }).filter((c) => c.userId !== input.me)
  return { changes, text: changesText(changes, next.currency, input.nameOf) }
}

/** Turning a split into items, or items into a split. */
export function conversionWarning(shares: Array<{ user_id: string; amount: number }>, currency: string, nameOf: (id: string) => string, way: 'to-items' | 'to-plain'): string | null {
  if (shares.length === 0) return null
  const each = shares.map((s) => `${nameOf(s.user_id)} ${formatMoney(s.amount, currency)}`)
  return way === 'to-items'
    ? `This replaces the split (${listed(each)}): they will owe nothing for it until they say what they had.`
    : `This gives each of them a new share: ${listed(each)}.`
}
