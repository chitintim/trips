import { writtenForPeople } from '../../../lib/errors/friendlyError'
// Calls for "Delete my account" and the admin's "Remove a test account" (migration 20261223120000 and the delete-account function).
import { supabase } from '../../../lib/supabase'
import { callRpc } from '../../../lib/callRpc'
import { friendlyMessage } from '../../../lib/errors/friendlyError'
import { formatMoneyExact, fromMinorUnits } from '../../../lib/money'
import { payGate, UNKNOWN_PAY_GATE, type PayGate } from '../../../lib/money/payGate'
import { holdWords } from '../../../lib/money/positionWords'
import { readTripMoney } from '../../../lib/queries/readTripMoney'
import { settleFirst } from '../../expenses/lib/askWords'

export const CONFIRM_PHRASE = 'delete my account'

export interface Blocker {
  kind: string
  trip_id?: string
  trip_name?: string
  amount_minor?: number
  currency?: string
  /** The trip is archived, so nothing on it can be settled until an organiser unarchives it. */
  archived?: boolean
}

/** A blocker of my own, with what I may be asked to pay on that trip (`payGate`): only with that can its sentence say what to do. */
export type MyBlocker = Blocker & { gate: PayGate; me: string; names: Record<string, string> }

export interface DeletionCheck {
  /** The details are already gone; only the sign-in is still to be closed. */
  deleted: boolean
  /** A deletion was started and has not finished. */
  in_progress?: boolean
  blockers: Blocker[]
}

export async function checkAccountDeletion(): Promise<DeletionCheck & { blockers: MyBlocker[] }> {
  const { data, error } = await callRpc<DeletionCheck>('account_deletion_check', {})
  if (error || !data) throw new Error(friendlyMessage(error))
  return { ...data, blockers: await gated(data.blockers) }
}

/** Each balance I owe, with that trip's gate. Where the trip's money cannot be read it is `unknown`, and nothing is asked. */
async function gated(blockers: Blocker[]): Promise<MyBlocker[]> {
  return Promise.all(
    blockers.map(async (b) => {
      const none = { ...b, gate: UNKNOWN_PAY_GATE, me: '', names: {} }
      if (b.kind !== 'balance' || !b.trip_id || (b.amount_minor ?? 0) >= 0) return none
      try {
        const [{ data }, money] = await Promise.all([supabase.auth.getSession(), readTripMoney(b.trip_id)])
        const me = data.session?.user.id ?? ''
        return { ...b, gate: payGate(money.input, me), me, names: money.names }
      } catch {
        return none
      }
    })
  )
}

export type DeletionResult<B extends Blocker = MyBlocker> = { ok: true } | { ok: false; message: string; blockers: B[]; signedOut?: boolean }

export async function requestDeletion(request: { action: 'delete_me' }): Promise<DeletionResult>
export async function requestDeletion(request: { action: 'remove_test_account' | 'resume_deletion'; userId: string }): Promise<DeletionResult<Blocker>>
export async function requestDeletion(request: { action: 'delete_me' } | { action: 'remove_test_account' | 'resume_deletion'; userId: string }): Promise<DeletionResult<Blocker>> {
  const { data, error } = await supabase.functions.invoke('delete-account', { body: { ...request, confirm: CONFIRM_PHRASE } })
  if (!error && data?.success) return { ok: true }
  // a non-2xx answer arrives as an error whose context is the response
  let body: { error?: string; blockers?: Blocker[] } | null = data ?? null
  const context = (error as { context?: unknown } | null)?.context
  if (context instanceof Response) body = await context.json().catch(() => null)
  return {
    ok: false,
    message: (writtenForPeople(body?.error) ? body?.error : null) || "We couldn't delete the account. Check your connection and try again.",
    blockers: request.action === 'delete_me' ? await gated(body?.blockers ?? []) : (body?.blockers ?? []),
    // 401: this device is no longer signed in, so pressing again can never work (usually the reply to a finished deletion was lost)
    ...(context instanceof Response && context.status === 401 && { signedOut: true }),
  }
}

/** What to do about a balance of mine that stops the deletion: only what the gate would ask. */
function myBalance(b: MyBlocker, trip: string, money: string): string {
  const archived = b.archived ? ' The trip is archived, so ask an organiser to unarchive it.' : ''
  const name = (id: string) => b.names[id] ?? 'someone'
  const gate = b.gate
  if (gate.kind === 'unknown') return `Couldn't check what you owe on ${trip}. Try again in a moment.`
  if (gate.kind === 'onHold') return `On ${trip}: ${holdWords(gate.hold, b.me, b.me, name)}${archived}`
  if (gate.kind === 'held') {
    if (gate.disputed) return `You've said money sent to you on ${trip} hasn't arrived. That needs sorting out before you can delete your account.${archived}`
    const who = [...new Set(gate.senders)].map(name)
    const list = who.length < 2 ? (who[0] ?? 'someone') : `${who.slice(0, -1).join(', ')} and ${who[who.length - 1]}`
    return `Confirm the ${gate.senders.length > 1 ? 'payments' : 'payment'} ${list} ${who.length > 1 ? 'say' : 'says'} they sent you on ${trip} first.${archived}`
  }
  if (b.archived) return `You still owe ${money} on ${trip}, which is archived. Ask an organiser to unarchive it, then settle up.`
  return gate.kind === 'pay' ? `You still owe ${money} on ${trip}. ${settleFirst(gate).replace(/\.$/, '')}, or ask an organiser.` : `You still owe ${money} on ${trip}. Ask an organiser.`
}

/** Why the account cannot be deleted yet, in plain words. */
export function blockerText(b: MyBlocker, subject?: 'you'): string
export function blockerText(b: Blocker, subject: 'they'): string
export function blockerText(b: Blocker | MyBlocker, subject: 'you' | 'they' = 'you'): string {
  const you = subject === 'you'
  const trip = b.trip_name ?? 'a trip'
  switch (b.kind) {
    case 'balance': {
      const minor = b.amount_minor ?? 0
      const currency = b.currency ?? 'GBP'
      const money = formatMoneyExact(fromMinorUnits(Math.abs(minor), currency), currency)
      if (you && minor < 0 && 'gate' in b) return myBalance(b, trip, money)
      const verb = minor < 0 ? 'They still owe' : you ? 'You are still owed' : 'They are still owed'
      return b.archived ? `${verb} ${money} on ${trip}, which is archived. Ask an organiser to unarchive it, then settle up.` : `${verb} ${money} on ${trip}. Settle up first, or ask an organiser.`
    }
    case 'balance_unknown':
      return `An expense on ${trip} has no exchange rate yet, so where ${you ? 'you stand' : 'they stand'} is not known. Ask an organiser to fix it first.`
    case 'last_organiser':
      return `${you ? 'You are' : 'They are'} the only organiser of ${trip}. Make someone else an organiser first, or archive or delete the trip.`
    case 'open_receipt':
      return `A shared receipt on ${trip} is waiting for ${you ? 'your' : 'their'} items. Answer it first.`
    case 'open_payment':
      return `A payment on ${trip} isn't confirmed yet. Get it sorted out first.`
    case 'only_admin':
      return `${you ? 'You are' : 'They are'} the only site admin, so this account cannot be deleted.`
    case 'admin_role':
      return `This is a site admin account. Ask another admin to remove the admin role first.`
    case 'not_test_account':
      return 'This account is not marked as a test account.'
    case 'not_found':
      return 'That account no longer exists.'
    default:
      return 'Something still depends on this account.'
  }
}
