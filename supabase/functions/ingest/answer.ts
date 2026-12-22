// What ingest does with the model's text: read it as an IngestResult and turn it into the proposal that is stored.
// The answer is prompted JSON (modelRequest.ts), so nothing about it is guaranteed. Pure, so it is tested offline.

import { AiCallError } from '../_shared/aiError.ts'
import { ValidationError } from '../_shared/errors.ts'
import { parseJsonAnswer } from '../_shared/promptedJson.ts'
import { IngestResultSchema, fromWireIngest, type IngestResult } from '../_shared/contracts/ingestResult.ts'
import { ProposalSchema, type ProposedAction } from '../_shared/contracts/aiProposal.ts'
import { eventTime } from './eventTime.ts'

const UNREADABLE = "We couldn't make sense of that. Try pasting less, or add it by hand."
const NOTHING_TO_ADD = "We couldn't find enough to add from that. Try a clearer photo, or add it by hand."

export function readIngestAnswer(text: string): IngestResult {
  let result: IngestResult
  try {
    result = IngestResultSchema.parse(fromWireIngest(parseJsonAnswer(text)))
  } catch {
    throw new AiCallError('unreadable', 'response did not match IngestResult', UNREADABLE)
  }
  // Times arrive as the model wrote them: only HH:MM gets through to the proposal and the client.
  if (result.classification === 'event') {
    result.event.start_time = eventTime(result.event.start_time)
    result.event.end_time = eventTime(result.event.end_time)
  }
  return result
}

/** Random idempotency key for proposal actions. */
function idempotencyKey(): string {
  return crypto.randomUUID().slice(0, 24)
}

/** Cuts a model-written string to what the proposal contract accepts. */
const cut = (s: string, max: number): string => s.slice(0, max)

/** Maps an IngestResult into a ProposedAction for the ai_proposals row. */
function toProposedAction(result: IngestResult, tripId: string): ProposedAction {
  switch (result.classification) {
    case 'booking': {
      const b = result.booking
      return {
        type: 'create_booking_draft',
        idempotency_key: idempotencyKey(),
        trip_id: tripId,
        title: cut(b.title, 200),
        vendor: b.vendor ?? null,
        confirmation_ref: b.confirmation_ref ?? null,
        amount: b.amount ?? null,
        currency: b.currency ?? null,
        booking_date: b.booking_date ?? null,
        cancellation_deadline: b.cancellation_deadline ?? null,
      }
    }
    case 'option': {
      // create_option requires a section_id, which is unknowable at ingest
      // time (the user picks the planning section in the review UI). Option
      // drafts are therefore returned to the client without an ai_proposals
      // row -- see the handler, which never calls this branch.
      throw new ValidationError('option drafts are handled by the client after choosing a section')
    }
    case 'event': {
      const e = result.event
      return {
        type: 'create_event',
        idempotency_key: idempotencyKey(),
        trip_id: tripId,
        title: cut(e.title, 200),
        event_date: e.event_date,
        start_time: e.start_time ?? null,
        end_time: e.end_time ?? null,
        all_day: e.all_day ?? undefined,
        category: e.category ?? undefined,
        location: e.place_name ?? null,
        description: e.description ?? null,
      }
    }
    case 'receipt': {
      const r = result.receipt
      return {
        type: 'create_expense_draft',
        idempotency_key: idempotencyKey(),
        trip_id: tripId,
        description: cut(r.vendor_name_english || r.vendor_name || 'Receipt', 500),
        amount: r.total,
        currency: r.currency,
        payment_date: r.receipt_date ?? undefined,
        category: 'food',
      }
    }
  }
}

/**
 * The proposal to store, checked against the contract. A photo can classify well and still hold nothing usable (a receipt
 * with no total, a booking with no title): that is a plain "couldn't read", not a server error.
 */
export function stageProposal(result: IngestResult, tripId: string, sourceText: string) {
  const parsed = ProposalSchema.safeParse({ trip_id: tripId, source_text: sourceText, actions: [toProposedAction(result, tripId)] })
  if (!parsed.success) throw new AiCallError('unreadable', 'answer has nothing to add', NOTHING_TO_ADD)
  return parsed.data
}
