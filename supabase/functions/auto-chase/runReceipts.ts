// Receipt passes (phase 2D), run every hour with the rest: the reminder before a "send to the table" receipt's claim deadline, applying deadlines that
// have passed, and the recoverable result notices. These are the receipt's own business, not the trip's reminder summary: they follow
// trips.receipt_notices_enabled, the trip's "pause every reminder" switch (reminders only), each person's own opt-out and their per-trip mute.
// Money correctness never depends on email, so a missing provider or a dry run only holds back the EMAILS; deadlines are still applied.
import { createReceiptSenders, type ReceiptNoticeSenders } from './receiptSenders.ts'
import { runReceiptPasses, type ReceiptPassSummary } from './receiptPassesRun.ts'
import type { Db, EmailSender, RunOptions } from './types.ts'
import { isDry } from './types.ts'

export async function runReceipts(
  db: Db, sender: EmailSender, now: Date, opts: RunOptions,
  deps: { passes?: typeof runReceiptPasses; senders?: (s: EmailSender, base: string) => ReceiptNoticeSenders | null } = {},
): Promise<ReceiptPassSummary | { skipped_reason: string }> {
  try {
    const makeSenders = deps.senders ?? createReceiptSenders
    // dry_run applies deadlines (the job always did) but sends none of the reminder or result emails: result notices stay recoverable for 7 days.
    // A dry run asked for in the request never gets here.
    const senders = isDry(opts) ? null : makeSenders(sender, opts.appBaseUrl)
    return await (deps.passes ?? runReceiptPasses)(db, now, senders)
  } catch (e) {
    console.warn('[auto-chase] receipt passes failed, continuing:', e instanceof Error ? e.message.slice(0, 120) : 'error')
    return { skipped_reason: 'pass_failed' }
  }
}
