import { looksTechnical } from '../../../lib/errors/friendlyError'
// Calls for "Delete my account" and the admin's "Remove a test account" (migration 20261223120000 and the delete-account function).
import { supabase } from '../../../lib/supabase'
import { callRpc } from '../../../lib/callRpc'
import { friendlyMessage } from '../../../lib/errors/friendlyError'
import { formatMoneyExact, fromMinorUnits } from '../../../lib/money'

export const CONFIRM_PHRASE = 'delete my account'

export interface Blocker {
  kind: string
  trip_id?: string
  trip_name?: string
  amount_minor?: number
  currency?: string
  /** The trip is archived, so nothing on it can be settled until an organiser unarchives it. */
  archived?: boolean
  /** A balance they owe only because of money not yet confirmed (`my_pay_held`): nothing is asked of them for it. */
  held?: boolean
}

export interface DeletionCheck {
  /** The details are already gone; only the sign-in is still to be closed. */
  deleted: boolean
  /** A deletion was started and has not finished. */
  in_progress?: boolean
  blockers: Blocker[]
}

export async function checkAccountDeletion(): Promise<DeletionCheck> {
  const { data, error } = await callRpc<DeletionCheck>('account_deletion_check', {})
  if (error || !data) throw new Error(friendlyMessage(error))
  return { ...data, blockers: await markHeld(data.blockers) }
}

/** Marks the balances that are held. Only ever asked about the caller; where it cannot be told, the balance is worded as before. */
async function markHeld(blockers: Blocker[]): Promise<Blocker[]> {
  return Promise.all(
    blockers.map(async (b) => {
      if (b.kind !== 'balance' || !b.trip_id || (b.amount_minor ?? 0) >= 0) return b
      const { data } = await callRpc<boolean>('my_pay_held', { p_trip_id: b.trip_id })
      return data === true ? { ...b, held: true } : b
    })
  )
}

export type DeletionResult = { ok: true } | { ok: false; message: string; blockers: Blocker[]; signedOut?: boolean }

export async function requestDeletion(request: { action: 'delete_me' } | { action: 'remove_test_account' | 'resume_deletion'; userId: string }): Promise<DeletionResult> {
  const { data, error } = await supabase.functions.invoke('delete-account', { body: { ...request, confirm: CONFIRM_PHRASE } })
  if (!error && data?.success) return { ok: true }
  // a non-2xx answer arrives as an error whose context is the response
  let body: { error?: string; blockers?: Blocker[] } | null = data ?? null
  const context = (error as { context?: unknown } | null)?.context
  if (context instanceof Response) body = await context.json().catch(() => null)
  return {
    ok: false,
    message: (body?.error && !looksTechnical(body.error) ? body.error : null) || "We couldn't delete the account. Check your connection and try again.",
    blockers: request.action === 'delete_me' ? await markHeld(body?.blockers ?? []) : (body?.blockers ?? []),
    // 401: this device is no longer signed in, so pressing again can never work (usually the reply to a finished deletion was lost)
    ...(context instanceof Response && context.status === 401 && { signedOut: true }),
  }
}

/** Why the account cannot be deleted yet, in plain words. */
export function blockerText(b: Blocker, subject: 'you' | 'they' = 'you'): string {
  const you = subject === 'you'
  const trip = b.trip_name ?? 'a trip'
  switch (b.kind) {
    case 'balance': {
      if (b.held && you) return `A payment to you on ${trip} isn't confirmed yet. It has to be settled before you can delete your account.`
      const minor = b.amount_minor ?? 0
      const currency = b.currency ?? 'GBP'
      const money = formatMoneyExact(fromMinorUnits(Math.abs(minor), currency), currency)
      const verb = minor < 0 ? (you ? 'You still owe' : 'They still owe') : you ? 'You are still owed' : 'They are still owed'
      return b.archived ? `${verb} ${money} on ${trip}, which is archived. Ask an organiser to unarchive it, then settle up.` : `${verb} ${money} on ${trip}. Settle up first, or ask an organiser.`
    }
    case 'balance_unknown':
      return `An expense on ${trip} has no exchange rate yet, so ${you ? 'your' : 'their'} balance is not known. Ask an organiser to fix it first.`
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
