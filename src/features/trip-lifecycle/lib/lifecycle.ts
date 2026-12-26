/**
 * Archive, hide, leave and delete (supabase/migrations/20261223110000_trip_lifecycle.sql). The database decides what is allowed; this file only reads the
 * columns the generated types do not know yet and puts the database's answers into plain words.
 */
import { formatMoneyMinor as formatExact, toMinorUnits } from '../../../lib/money'
import { formatMoneyMinor } from '../../expenses/lib/formatMoney'
import type { SettleRow } from '../../people/lib/settleRows'
import { settleFirst } from '../../expenses/lib/askWords'
import type { PayPermit } from '../../../lib/money/payGate'
import { HELD_CONFIRM_ALONE, HELD_DISPUTED, HELD_DISPUTED_ALONE, paymentWaitingFor } from '../../expenses/lib/heldWords'

export function isArchived(trip: object | null | undefined): boolean {
  return !!(trip as { archived_at?: string | null } | null | undefined)?.archived_at
}

export function isHiddenByMe(participant: object | null | undefined): boolean {
  return !!(participant as { hidden_at?: string | null } | null | undefined)?.hidden_at
}

export interface LeaveBlocker {
  code: 'not_member' | 'last_organiser' | 'open_payment' | 'missing_rates' | 'balance'
  direction?: 'pay' | 'receive'
  other_name?: string
  amount?: number | string
  currency?: string
  status?: string
  /** balance: minor units of the trip currency, positive = owed to the person */
  net_minor?: number | string
}

export interface LeaveCheck {
  can_leave: boolean
  blockers: LeaveBlocker[]
}

export interface DeleteCheck {
  can_delete: boolean
  reason: 'not_allowed' | 'carried_balance' | 'has_money' | null
  /** A site admin may delete anyway: everyone on the trip is a test account or the admin. */
  override_available: boolean
  name?: string
  counts?: { people: number; expenses: number; payments: number }
}

export interface PersonBalance {
  userId: string
  name: string
  netBalanceMinor: number
}

/** What `userId` has sent and not had confirmed, by receiver, in minor units (`disputed`: the part answered "it hasn't arrived"). */
export function sentBy(settlements: ReadonlyArray<{ from_user_id: string; to_user_id: string; status: string | null; amount: number; currency?: string | null; receipt_disputed_at?: string | null }>, userId: string, baseCurrency: string): Map<string, { minor: number; disputed: number }> {
  const out = new Map<string, { minor: number; disputed: number }>()
  for (const s of settlements) {
    if (s.from_user_id !== userId || s.status !== 'marked_paid' || (s.currency ?? baseCurrency) !== baseCurrency) continue
    const minor = toMinorUnits(Number(s.amount), baseCurrency)
    const was = out.get(s.to_user_id) ?? { minor: 0, disputed: 0 }
    out.set(s.to_user_id, { minor: was.minor + minor, disputed: was.disputed + (s.receipt_disputed_at ? minor : 0) })
  }
  return out
}

/**
 * One sentence per thing in the way. Whether something is in the way is the database's answer (received payments only); the amounts said are
 * each person's position (`balances`, waiting payments counted: lib/money/position), which also lets a balance name who to pay.
 */
export function blockerSentences(
  blockers: LeaveBlocker[],
  balances: PersonBalance[] | null,
  userId: string,
  /** Settle up's own rows (`people/lib/settleRows`), for "to whom". */
  rows: ReadonlyArray<Omit<SettleRow, 'currency'> & { currency?: string }> = [],
  /** Who owes only because of money not yet confirmed (`heldPayers`), and, for the reader, whether they have said it hasn't arrived. */
  held: { ids: ReadonlySet<string>; disputed: boolean; /** Which held people have answered that it hasn't arrived. */ disputedIds?: ReadonlySet<string>; /** The reader's own unconfirmed payments (`sentBy`). */ sentByMe?: ReadonlyMap<string, { minor: number; disputed: number }> } = { ids: new Set(), disputed: false },
): string[] {
  const meHeld = held.ids.has(userId)
  // a held person's listed payment: nobody can settle it until they have answered (review 166 S1)
  // whose payment is waiting is said where it is the reader's own, with its amount (triage A6)
  const heldLine = (payer: string, name: string, money: string, currency: string) => {
    const mine = held.sentByMe?.get(payer)
    const own = (m: number) => `the ${formatMoneyMinor(m, currency)} you sent them`
    return held.disputedIds?.has(payer)
      ? `${name} is listed to pay you ${money}, but says ${mine?.disputed ? own(mine.disputed) : 'a payment sent to them'} hasn't arrived. It needs sorting out first.`
      : `${name} is listed to pay you ${money}, once they've confirmed ${mine ? own(mine.minor) : 'a payment sent to them'}. Ask ${name} to confirm it.`
  }
  // The payments listed to be made that involve the reader, by person: held is told from the id (`heldPayers`), never from a name or a sum.
  const listed = rows.filter((t) => t.from === userId || t.to === userId)
  /** What to do about a listed line: settle it where its payer may be asked, else why it waits. */
  const next = (t: { permit?: PayPermit; onHold?: (viewerId: string) => string }) => (t.permit ? ` ${settleFirst(t.permit)}` : t.onHold ? ` ${t.onHold(userId)}` : '')
  // the people a listed line has been said about, so the balance does not say it again
  const explained = new Set<string>()
  let listSaid = false
  const listedSentences = (tripCurrency: string) =>
    listed.flatMap((t) => {
      const money = formatMoneyMinor(t.minor, t.currency ?? tripCurrency)
      explained.add(t.from === userId ? t.to : t.from)
      // a listed payment of a held person is not asked for, and one on hold says why it waits
      if (t.from === userId) return meHeld ? [] : [`You still owe ${t.toName} ${money}.${next(t)}`]
      if (!held.ids.has(t.from)) return [`${t.fromName} is due to pay you ${money}.${next(t)}`]
      return [heldLine(t.from, t.fromName, money, t.currency ?? tripCurrency)]
    })
  const sentences = blockers.flatMap((b) => {
    switch (b.code) {
      case 'not_member':
        return ['You are not on this trip.']
      case 'last_organiser':
        return ['You’re the only organiser. Make someone else an organiser first (People tab).']
      case 'missing_rates':
        return ['Some expenses you are part of have no exchange rate yet, so where you stand isn’t known. Add the rates first.']
      case 'open_payment': {
        // the database names the other person but gives no id: the listed payments are said from Settle up's rows, which have one
        if (b.status === 'suggested' && listed.length > 0) {
          if (listSaid) return []
          listSaid = true
          return listedSentences(b.currency as string)
        }
        const money = formatMoneyMinor(toMinorUnits(Number(b.amount), b.currency as string), b.currency as string)
        const who = b.other_name ?? 'someone'
        if (b.direction === 'receive') {
          if (meHeld && held.disputed && b.status === 'marked_paid') return [`${who} says they sent you ${money}. ${HELD_DISPUTED}`]
          if (b.status === 'marked_paid') return [`${who} says they sent you ${money}. Confirm it first.`]
          // no listed row to tell the person from (not read yet): only a name that is one person's says who it is, never the sum
          const namesakes = balances?.filter((p) => p.name === b.other_name) ?? []
          if (namesakes.length === 1 && held.ids.has(namesakes[0]!.userId)) {
            explained.add(namesakes[0]!.userId)
            return [heldLine(namesakes[0]!.userId, who, money, b.currency as string)]
          }
          return [`${who} is due to pay you ${money}. Settle up first.`]
        }
        // a listed payment of a held person is not asked for
        if (meHeld && b.status !== 'marked_paid') return []
        return [b.status === 'marked_paid' ? `${who} hasn’t confirmed your ${money} payment yet.` : `You still owe ${who} ${money}. Settle up first.`]
      }
      case 'balance': {
        const currency = b.currency as string
        const stands = balances?.find((p) => p.userId === userId)?.netBalanceMinor
        const net = stands ?? Number(b.net_minor)
        // Nothing left once the waiting payments are counted: "hasn't confirmed your payment yet" says all there is to say.
        if (net === 0 || (meHeld && net < 0)) return []
        const named = rows.filter((t) => (net < 0 ? t.from === userId : t.to === userId))
        if (named.length === 0) {
          const money = formatMoneyMinor(Math.abs(net), currency)
          return [net < 0 ? `You still owe ${money}. Settle up first.` : `You are still owed ${money}. Settle up first.`]
        }
        return named.flatMap((t) => {
          if (explained.has(net > 0 ? t.from : t.to)) return []
          // somebody held is listed as paying, and pays nothing until they have answered
          if (net > 0 && held.ids.has(t.from)) return `${paymentWaitingFor(t.fromName, held.disputedIds?.has(t.from))}.`
          const money = formatMoneyMinor(t.minor, currency)
          return net < 0 ? `You still owe ${t.toName} ${money}.${next(t)}` : `${t.fromName} still owes you ${money}.${next(t)}`
        })
      }
      default:
        return []
    }
  })
  // a held person with nothing else said still learns what is in the way
  if (meHeld && sentences.length === 0 && blockers.some((b) => b.code === 'balance' || b.code === 'open_payment')) return [held.disputed ? HELD_DISPUTED_ALONE : HELD_CONFIRM_ALONE]
  return [...new Set(sentences)]
}

/** What the archive sheet lists as not settled: each payment to make, then once for each held person (nothing for them to pay). */
export function archiveLines(rows: ReadonlyArray<SettleRow>, viewerId?: string): string[] {
  return [
    ...rows.filter((r) => !r.held).map((r) => `${r.fromName} pays ${r.toName} ${formatExact(r.minor, r.currency, { mode: 'exact' })}`),
    // why one of those waits, said once
    ...new Set(rows.flatMap((r) => (r.onHold ? [r.onHold(viewerId)] : []))),
    ...[...new Map(rows.filter((r) => r.held).map((r) => [r.fromName, !!r.heldDisputed]))].map(([name, disputed]) => paymentWaitingFor(name, disputed)),
  ]
}

/** Why a trip cannot be deleted, or null when it can (with or without the admin's override). */
export function deleteRefusal(check: DeleteCheck): string | null {
  if (check.can_delete || check.override_available) return null
  if (check.reason === 'carried_balance') return 'A balance from this trip has been carried into another trip, so it can’t be deleted. Archive it instead.'
  if (check.reason === 'has_money') return 'This trip has expenses or payments on it and other people have been part of it, so it can’t be deleted. Archive it instead: nothing is lost and it sends no more emails.'
  return 'Only the person who made this trip, while they organise it, or a site admin can delete it.'
}

/** The name must be typed again (spaces around it and capitals do not matter, as in the database). */
export function nameMatches(typed: string, name: string): boolean {
  return typed.trim().toLowerCase() === name.trim().toLowerCase() && typed.trim() !== ''
}
