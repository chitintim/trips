// The organiser's "what was sent" list: row shape, status wording, and the sent-or-not rule.
// `notifications.status`, `.title` and `.detail` come from migration 20261222150000_reminders.sql; src/types/database.types.ts is not
// regenerated yet, so the row type is local.

export type EmailLogStatus = 'pending' | 'sent' | 'failed' | 'skipped'

export interface EmailLogRow {
  id: string
  trip_id: string
  user_id: string
  kind: string
  entity_type: string | null
  entity_id: string | null
  channel: string
  dedupe_key: string
  sent_at: string
  /** NULL = written before the status column existed (or by payment-notice / receipt-notice): counts as sent unless channel is 'skipped'. */
  status?: EmailLogStatus | null
  /** What the email was about, saved at the time (so a deleted to-do still reads right). */
  title?: string | null
  /** Short machine reason: opted_out, muted, no_provider, paused, send_failed, permanent:<status>. Never an address. */
  detail?: string | null
}

/** The per-person, per-day lock row of the daily email. It is bookkeeping, not an email of its own. */
export const DAILY_LOCK_KIND = 'digest'

/** Did this row's email go out? Only these rows count towards reminder caps. */
export function wasSent(n: Pick<EmailLogRow, 'status' | 'channel'>): boolean {
  if (n.status === 'sent') return true
  if (n.status === null || n.status === undefined) return n.channel !== 'skipped'
  return false
}

export type EmailLogTone = 'success' | 'warning' | 'neutral' | 'error'

export interface EmailLogStatusInfo {
  label: string
  /** One plain sentence for the reason, or null. */
  reason: string | null
  tone: EmailLogTone
  /** True for rows the organiser should look at: not sent (and not going to be). */
  notSent: boolean
}

const SKIP_REASONS: Record<string, string> = {
  opted_out: 'They turned reminder emails off',
  muted: 'They muted this trip',
  no_provider: "Email isn't set up yet",
  paused: 'Reminders are paused for this trip',
  personal_off: 'They turned these emails off',
  no_email: 'They have no email address',
  not_joined: 'They haven’t joined the trip yet',
}

export function emailLogStatus(n: Pick<EmailLogRow, 'status' | 'channel' | 'detail'>): EmailLogStatusInfo {
  if (wasSent(n)) return { label: 'Sent', reason: null, tone: 'success', notSent: false }
  if (n.status === 'pending') return { label: 'Sending', reason: null, tone: 'neutral', notSent: false }
  if (n.status === 'failed') {
    if (n.detail?.startsWith('permanent')) return { label: 'Not sent', reason: 'The address was refused', tone: 'error', notSent: true }
    return { label: 'Will retry', reason: 'The email service had a problem. We will try again soon', tone: 'warning', notSent: false }
  }
  // skipped (or a legacy NULL-status row logged with channel 'skipped')
  const reason = (n.detail && SKIP_REASONS[n.detail]) || null
  return { label: 'Not sent', reason, tone: 'neutral', notSent: true }
}
