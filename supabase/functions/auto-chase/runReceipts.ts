// Receipt passes (phase 2D), run every hour with the rest: the reminder before a "send to the table" receipt's claim deadline, applying deadlines that
// have passed, and the recoverable result notices. These are the receipt's own business, not the trip's reminder summary: they follow
// trips.receipt_notices_enabled, the trip's "pause every reminder" switch (reminders only), each person's own opt-out and their per-trip mute.
// Money correctness never depends on email, so a missing provider or a dry run only holds back the EMAILS; deadlines are still applied.
import { createReceiptSenders, type ReceiptNoticeSenders } from './receiptSenders.ts'
import { runReceiptPasses, type PlannedReceiptReminder, type ReceiptPassSummary } from './receiptPassesRun.ts'
import { localDate, localTimeText, recipientZone } from './localTime.ts'
import type { Db, EmailSender, PlannedEmail, RunOptions } from './types.ts'
import { isDry } from './types.ts'

export async function runReceipts(
  db: Db, sender: EmailSender, now: Date, opts: RunOptions,
  deps: { passes?: typeof runReceiptPasses; senders?: (s: EmailSender, base: string) => ReceiptNoticeSenders | null; planned?: PlannedEmail[]; planOnly?: boolean } = {},
): Promise<ReceiptPassSummary | { skipped_reason: string }> {
  try {
    const makeSenders = deps.senders ?? createReceiptSenders
    // dry_run applies deadlines (the job always did) but sends none of the reminder or result emails: result notices stay recoverable for 7 days.
    // A dry run asked for in the request only plans (planOnly): it applies nothing. Reminders that would go out are added to the run's plan.
    const senders = isDry(opts) || deps.planOnly ? null : makeSenders(sender, opts.appBaseUrl)
    const onPlanned = deps.planned && (isDry(opts) || deps.planOnly)
      ? (r: PlannedReceiptReminder) => {
          const zone = recipientZone(null)
          deps.planned!.push({ user_id: r.userId, kind: 'receipt_reminder', trip_ids: [r.tripId], kinds: ['receipt_reminder'], items: 1, subject: `Receipt reminder: ${r.description}`, local_date: localDate(now, zone), local_time: localTimeText(now, zone), zone })
        }
      : undefined
    return await (deps.passes ?? runReceiptPasses)(db, now, senders, { onPlanned, planOnly: deps.planOnly })
  } catch (e) {
    console.warn('[auto-chase] receipt passes failed, continuing:', e instanceof Error ? e.message.slice(0, 120) : 'error')
    return { skipped_reason: 'pass_failed' }
  }
}
