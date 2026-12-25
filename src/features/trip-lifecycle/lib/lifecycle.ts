/**
 * Archive, hide, leave and delete (supabase/migrations/20261223110000_trip_lifecycle.sql). The database decides what is allowed; this file only reads the
 * columns the generated types do not know yet and puts the database's answers into plain words.
 */
import { toMinorUnits } from '../../../lib/money'
import { formatMoneyMinor } from '../../expenses/lib/formatMoney'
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

/**
 * One sentence per thing in the way. Whether something is in the way is the database's answer (received payments only); the amounts said are
 * each person's position (`balances`, waiting payments counted: lib/money/position), which also lets a balance name who to pay.
 */
export function blockerSentences(
  blockers: LeaveBlocker[],
  balances: PersonBalance[] | null,
  userId: string,
  /** Settle up's own rows (`people/lib/settleRows`), for "to whom". */
  rows: ReadonlyArray<{ from: string; to: string; fromName: string; toName: string; minor: number }> = [],
  /** Who owes only because of money not yet confirmed (`heldPayers`), and, for the reader, whether they have said it hasn't arrived. */
  held: { ids: ReadonlySet<string>; disputed: boolean; /** Which held people have answered that it hasn't arrived. */ disputedIds?: ReadonlySet<string> } = { ids: new Set(), disputed: false },
): string[] {
  const meHeld = held.ids.has(userId)
  // held people whose listed payment to the reader has been explained already, so the balance does not say it again
  const explained = new Set<string>()
  const sentences = blockers.flatMap((b) => {
    switch (b.code) {
      case 'not_member':
        return ['You are not on this trip.']
      case 'last_organiser':
        return ['You’re the only organiser. Make someone else an organiser first (People tab).']
      case 'missing_rates':
        return ['Some expenses you are part of have no exchange rate yet, so where you stand isn’t known. Add the rates first.']
      case 'open_payment': {
        const money = formatMoneyMinor(toMinorUnits(Number(b.amount), b.currency as string), b.currency as string)
        const who = b.other_name ?? 'someone'
        if (b.direction === 'receive') {
          if (meHeld && held.disputed && b.status === 'marked_paid') return [`${who} says they sent you ${money}. ${HELD_DISPUTED}`]
          // a listed payment of a held person: nobody can settle it until that person has answered (review 166 S1)
          const amount = toMinorUnits(Number(b.amount), b.currency as string)
          const payer =
            b.status === 'marked_paid'
              ? undefined
              : (rows.find((t) => t.to === userId && held.ids.has(t.from) && t.minor === amount)?.from ?? balances?.find((p) => held.ids.has(p.userId) && p.name === b.other_name)?.userId)
          if (payer) {
            explained.add(payer)
            return [
              held.disputedIds?.has(payer)
                ? `${who} is listed to pay you ${money}, but says a payment sent to them hasn't arrived. It needs sorting out first.`
                : `${who} is listed to pay you ${money}, once they've confirmed a payment sent to them. Ask ${who} to confirm it.`,
            ]
          }
          return [b.status === 'marked_paid' ? `${who} says they sent you ${money}. Confirm it first.` : `${who} is due to pay you ${money}. Settle up first.`]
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
          if (net > 0 && explained.has(t.from)) return []
          // somebody held is listed as paying, and pays nothing until they have answered
          if (net > 0 && held.ids.has(t.from)) return `${paymentWaitingFor(t.fromName, held.disputedIds?.has(t.from))}.`
          const money = formatMoneyMinor(t.minor, currency)
          return net < 0 ? `You still owe ${t.toName} ${money}. Settle up first.` : `${t.fromName} still owes you ${money}. Settle up first.`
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
