// Claim, send, finish: the one way the reminder engine writes to `notifications` and talks to the email provider.
//
// THE RULE (the payment and receipt notices already worked like this; the daily digest did not): a row is CLAIMED before anything is sent, the
// unique `dedupe_key` is the lock, and the row says what happened afterwards:
//   pending  claimed, the send is in flight (a row left pending for more than 15 minutes means the run died: the next run may claim it again)
//   sent     the provider accepted the message (sent_at is then the real send time; channel becomes 'email')
//   failed   the send failed. It is tried again on a later run (not when the failure was permanent), and it is NOT counted: not as a reminder for the
//            cap, not as "already announced", not as the person's email for the day
//   skipped  deliberately not sent (the person turned reminders off, no email provider, the trip is paused)
// Old rows (written before this existed, and by payment-notice / receipt-notice) have status NULL: they count as sent unless channel = 'skipped'.
// While a row is pending, failed or skipped its channel stays 'skipped', so an older copy of the Emails panel never shows an unsent mail as sent.
//
// A crash between "the provider accepted it" and "marked sent" is covered twice: the row stays pending, a later run claims it again, and the
// provider's own Idempotency-Key (user, date and a hash of the content) answers with the first message instead of sending a second one.
import { EmailSendError, type EmailMessage, type EmailSendReceipt } from '../_shared/emailSender.ts'
import type { Db, EmailSender } from './types.ts'

export type NotificationStatus = 'pending' | 'sent' | 'failed' | 'skipped'

export const PENDING_STALE_MS = 15 * 60_000
/** A failed or pending row nobody picked up again after this long is given up on (kept for the log, marked skipped). */
export const GIVE_UP_MS = 24 * 3600_000

export interface NotificationRow {
  id?: string
  trip_id?: string
  user_id: string
  kind: string
  entity_type?: string | null
  entity_id?: string | null
  channel?: string | null
  dedupe_key: string
  sent_at?: string | null
  /** Read as a plain string: a row from an older copy of the code may hold anything. */
  status?: string | null
  title?: string | null
  detail?: string | null
}

/** Did this row's email really go out? NULL status = written by the old code or by a notice function: sent unless it was logged as skipped. */
export function isSentRow(r: Pick<NotificationRow, 'status' | 'channel'>): boolean {
  if (r.status === 'sent') return true
  if (r.status === null || r.status === undefined) return r.channel !== 'skipped'
  return false
}

export function isPermanentFailure(r: Pick<NotificationRow, 'status' | 'detail'>): boolean {
  return r.status === 'failed' && typeof r.detail === 'string' && r.detail.startsWith('permanent')
}

export type ClaimOutcome =
  | { claimed: true; id: string; reclaimed: boolean }
  | { claimed: false; reason: 'sent' | 'in_flight' | 'permanent' | 'skipped_final' | 'error' }

export interface ClaimInput {
  trip_id: string
  user_id: string
  kind: string
  entity_type: string | null
  entity_id: string | null
  dedupe_key: string
  title?: string | null
}

function isDuplicate(error: { code?: string; message?: string } | null): boolean {
  return !!error && (error.code === '23505' || /duplicate key|unique constraint/i.test(error.message ?? ''))
}

/**
 * Claim `dedupe_key`: insert it as pending, or take over an earlier attempt that did not finish. At most one caller wins (the insert, or the
 * compare-and-set update on the old status). `reclaimSkipped`: also take over a row that was skipped earlier (a person who has turned emails back on).
 */
export async function claimNotification(db: Db, input: ClaimInput, now: Date, opts: { reclaimSkipped?: boolean } = {}): Promise<ClaimOutcome> {
  const nowIso = now.toISOString()
  const { data, error } = await db
    .from('notifications')
    .insert({ ...input, title: input.title ?? null, channel: 'skipped', status: 'pending', sent_at: nowIso })
    .select('id')
  if (!error) {
    const id = (data as Array<{ id: string }> | null)?.[0]?.id
    return id ? { claimed: true, id, reclaimed: false } : { claimed: false, reason: 'error' }
  }
  if (!isDuplicate(error)) {
    console.warn('[auto-chase] claim failed:', error.code ?? '', input.kind)
    return { claimed: false, reason: 'error' }
  }
  const { data: existing, error: readError } = await db
    .from('notifications')
    .select('id, status, channel, sent_at, detail')
    .eq('dedupe_key', input.dedupe_key)
    .maybeSingle()
  if (readError || !existing) return { claimed: false, reason: 'error' }
  const row = existing as NotificationRow & { id: string }
  if (isSentRow(row)) return { claimed: false, reason: 'sent' }
  if (isPermanentFailure(row)) return { claimed: false, reason: 'permanent' }
  const age = now.getTime() - (Date.parse(row.sent_at ?? '') || 0)
  if (row.status === 'pending' && age < PENDING_STALE_MS) return { claimed: false, reason: 'in_flight' }
  if (row.status === 'skipped' && !opts.reclaimSkipped) return { claimed: false, reason: 'skipped_final' }

  // Take it over, but only if nobody changed it since we read it (the old status, and for pending rows the old claim time, must still match).
  let q = db.from('notifications').update({ status: 'pending', channel: 'skipped', sent_at: nowIso, detail: null, title: input.title ?? null }).eq('id', row.id)
  q = row.status == null ? q.is('status', null) : q.eq('status', row.status)
  if (row.sent_at) q = q.eq('sent_at', row.sent_at)
  const { data: won, error: casError } = await q.select('id')
  if (casError || !(won as unknown[] | null)?.length) return { claimed: false, reason: 'in_flight' }
  return { claimed: true, id: row.id, reclaimed: true }
}

/** Record the outcome of a claimed row. Retried once; a lost update leaves the row pending, which a later run claims again (and the provider de-duplicates). */
export async function finishNotification(
  db: Db,
  id: string,
  outcome: { status: Exclude<NotificationStatus, 'pending'>; detail?: string | null; now: Date },
): Promise<boolean> {
  const patch = {
    status: outcome.status,
    channel: outcome.status === 'sent' ? 'email' : 'skipped',
    detail: outcome.detail ?? null,
    sent_at: outcome.now.toISOString(),
  }
  for (let attempt = 0; attempt < 2; attempt++) {
    const { error } = await db.from('notifications').update(patch).eq('id', id)
    if (!error) return true
  }
  console.warn('[auto-chase] could not record the outcome of a claimed notification')
  return false
}

/** Rows that sat pending or failed for more than a day are closed off (kept for the log). One statement per run. */
export async function giveUpOldAttempts(db: Db, now: Date): Promise<void> {
  const cutoff = new Date(now.getTime() - GIVE_UP_MS).toISOString()
  for (const status of ['pending', 'failed'] as const) {
    const { error } = await db.from('notifications').update({ status: 'skipped', detail: 'gave_up' }).eq('status', status).lt('sent_at', cutoff)
    if (error) console.warn('[auto-chase] could not close old attempts:', error.code ?? '')
  }
}

// ---------------------------------------------------------------------------------------------------------------------------------------------

/** Never let an address reach a log line. */
export function redact(text: string): string {
  return text.replace(/[^\s<>"',;]+@[^\s<>"',;]+/g, '[address]')
}

export type SendResult =
  | { ok: true; receipt: EmailSendReceipt }
  | { ok: false; detail: string; retryable: boolean }

/** Send one message; never throws. A permanent failure carries `permanent:<status>` in `detail` (those are not retried). */
export async function sendSafely(sender: EmailSender, message: EmailMessage): Promise<SendResult> {
  try {
    return { ok: true, receipt: await sender.send(message) }
  } catch (e) {
    if (e instanceof EmailSendError) {
      return { ok: false, retryable: e.retryable, detail: e.retryable ? 'send_failed' : `permanent:${e.status ?? 'refused'}` }
    }
    console.warn('[auto-chase] send failed:', redact(e instanceof Error ? e.message : String(e)).slice(0, 200))
    return { ok: false, retryable: true, detail: 'send_failed' }
  }
}

/**
 * The provider's Idempotency-Key for one email: `base` plus a hash of exactly what is sent. A retry of the same email is
 * answered with the first one; an email whose content has changed gets a new key (reusing a key with another body is
 * refused by the provider, 409).
 */
export async function contentKey(base: string, message: EmailMessage): Promise<string> {
  const text = JSON.stringify([message.toEmail, message.toName ?? '', message.subject, message.text, message.html ?? '', message.unsubscribeUrl ?? ''])
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))
  return `${base}:${[...digest.slice(0, 12)].map((b) => b.toString(16).padStart(2, '0')).join('')}`
}

export const defaultSleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
