import { useCallback } from 'react'
import { useAuth } from '../../../hooks/useAuth'
import { useLogActivity, type ActivityFeedEntry } from '../../../lib/queries/useActivityFeed'
import type { Json } from '../../../types/database.types'
import { formatMoneyExact } from '../../../lib/money/format'

/**
 * Typed activity verbs (plan §14: activity_feed written by mutations).
 *
 * Wiring status:
 *  - Everything built by workstream G (organizer console, chat proposal
 *    apply, checklists, bookings) calls useTripActivityLog directly.
 *  - Call sites inside COMPLETED features are the coordinator's to wire
 *    (this workstream must not edit them). Suggested wiring:
 *      rsvp_changed          -> useUpdateConfirmationStatus (useConfirmations.ts)
 *      vote_cast             -> useAnswer (usePlanning.ts)
 *      poll_closed           -> the decisions feature's auto/manual close path
 *      expense_added         -> QuickCaptureSheet / ExpenseEditorWizard submit
 *      settlement_confirmed  -> useUpdateSettlementStatus (status -> 'confirmed')
 *      settlement_marked_paid -> useUpdateSettlementStatus (status -> 'marked_paid'), via MarkPaidSheet
 *      option_added          -> useCreateOption / PasteALinkSheet
 *      participant_joined    -> useAddParticipant
 */
export type ActivityVerb =
  | 'rsvp_changed'
  | 'confirmations_reset'
  | 'vote_cast'
  | 'poll_closed'
  | 'decision_reopened'
  | 'question_deleted'
  | 'option_added'
  | 'option_suggested'
  | 'expense_added'
  | 'settlement_confirmed'
  | 'settlement_marked_paid'
  | 'settlement_duplicate_removed'
  | 'settlement_recorded_on_behalf'
  | 'settlement_confirmed_by_email'
  | 'settlement_receipt_disputed'
  | 'settlement_receipt_requested'
  | 'settlement_re_asked'
  | 'settlement_retracted'
  | 'booking_added'
  | 'booking_updated'
  | 'event_added'
  | 'event_updated'
  | 'proposal_applied'
  | 'checklist_added'
  | 'checklist_completed'
  | 'nudge_drafted'
  | 'chase_settings_updated'
  | 'status_changed'
  | 'participant_joined'
  | 'milestone_materialized'
  | 'proposal_auto_applied'
  | 'receipt_table_share_changed'

export interface ActivityEntity {
  type: string
  id?: string
  /** Human-readable label of the entity ("Kumo dinner", "Chalet booking"). */
  label?: string
}

export interface LogActivityInput {
  verb: ActivityVerb
  entity?: ActivityEntity
  metadata?: Record<string, Json | undefined>
}

/**
 * Thin typed wrapper over useLogActivity: stamps the current user as actor
 * and enforces the ActivityVerb union. Fire-and-forget — activity logging
 * must never block or fail the primary mutation, so errors are swallowed.
 */
export function useTripActivityLog(tripId: string) {
  const { user } = useAuth()
  const logActivity = useLogActivity(tripId)

  return useCallback(
    (input: LogActivityInput) => {
      logActivity.mutate(
        {
          actor: user?.id ?? null,
          verb: input.verb,
          entity: (input.entity as unknown as Json) ?? null,
          metadata: (input.metadata as unknown as Json) ?? null,
        },
        { onError: () => undefined }
      )
    },
    // logActivity from useMutation is stable enough for this use; user?.id keys identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tripId, user?.id]
  )
}

// ---------------------------------------------------------------------------
// Human-readable rendering (activity feed panel)
// ---------------------------------------------------------------------------

interface VerbTemplate {
  icon: string
  /** (entityLabel) => phrase after the actor's name. */
  phrase: (entityLabel: string | null) => string
}

const VERB_TEMPLATES: Record<ActivityVerb, VerbTemplate> = {
  rsvp_changed: { icon: '📝', phrase: (e) => `updated their reply to Are you coming?${e ? `: ${e}` : ''}` },
  confirmations_reset: { icon: '🧹', phrase: (e) => `reset replies to Are you coming?${e ? ` (${e} cleared)` : ''}` },
  vote_cast: { icon: '❓', phrase: (e) => `answered${e ? ` "${e}"` : ' a question'}` },
  poll_closed: { icon: '🏁', phrase: (e) => `closed the question${e ? ` "${e}"` : ''}` },
  decision_reopened: { icon: '↩️', phrase: (e) => `reopened the question${e ? ` "${e}"` : ''}` },
  question_deleted: { icon: '🗑️', phrase: (e) => `deleted the question${e ? ` "${e}"` : ''}` },
  option_added: { icon: '💡', phrase: (e) => `added the option${e ? ` "${e}"` : ''}` },
  option_suggested: { icon: '💡', phrase: (e) => `suggested${e ? ` "${e}"` : ' an option'}` },
  expense_added: { icon: '💰', phrase: (e) => `added the expense${e ? ` "${e}"` : ''}` },
  settlement_confirmed: { icon: '🤝', phrase: (e) => `confirmed a payment${e ? ` (${e})` : ''}` },
  settlement_marked_paid: { icon: '💸', phrase: (e) => `marked a payment as paid${e ? ` (${e})` : ''}` },
  settlement_duplicate_removed: { icon: '🧹', phrase: (e) => `removed a duplicate payment${e ? ` (${e})` : ''}` },
  settlement_recorded_on_behalf: { icon: '🛟', phrase: (e) => `recorded a payment as settled on someone's behalf${e ? ` (${e})` : ''}` },
  settlement_confirmed_by_email: { icon: '📧', phrase: (e) => `confirmed receipt by email${e ? ` (${e})` : ''}` },
  settlement_receipt_disputed: { icon: '⚠️', phrase: (e) => `says they haven't received a payment${e ? ` (${e})` : ''}` },
  settlement_receipt_requested: { icon: '✉️', phrase: (e) => `emailed a receipt confirmation request${e ? ` (${e})` : ''}` },
  settlement_re_asked: { icon: '🔁', phrase: (e) => `asked for a payment to be checked again${e ? ` (${e})` : ''}` },
  settlement_retracted: { icon: '↩️', phrase: (e) => `took back "marked as paid"${e ? ` (${e})` : ''}` },
  booking_added: { icon: '🧾', phrase: (e) => `marked${e ? ` "${e}"` : ' an item'} as booked` },
  booking_updated: { icon: '🧾', phrase: (e) => `updated the booking details${e ? ` for "${e}"` : ''}` },
  event_added: { icon: '📅', phrase: (e) => `added${e ? ` "${e}"` : ' something'} to the plan` },
  event_updated: { icon: '📅', phrase: (e) => `updated${e ? ` "${e}"` : ' something'} on the plan` },
  proposal_applied: { icon: '✨', phrase: (e) => `approved suggested changes${e ? ` (${e})` : ''}` },
  checklist_added: { icon: '📋', phrase: (e) => `added${e ? ` "${e}"` : ' an item'} to the to-dos` },
  checklist_completed: { icon: '✅', phrase: (e) => `marked${e ? ` "${e}"` : ' a to-do'} done` },
  nudge_drafted: { icon: '👋', phrase: (e) => `drafted a reminder${e ? ` to ${e}` : ''}` },
  chase_settings_updated: { icon: '⚙️', phrase: () => 'updated the reminder settings' },
  status_changed: { icon: '🚦', phrase: (e) => `moved the trip${e ? ` to "${e}"` : ' forward'}` },
  participant_joined: { icon: '🎉', phrase: (e) => `joined the trip${e ? ` as ${e}` : ''}` },
  milestone_materialized: { icon: '📌', phrase: (e) => `put${e ? ` "${e}"` : ' a date-based milestone'} on the plan` },
  // Rendered by renderActivity (needs the row's metadata); this is only the fallback when the metadata is missing.
  receipt_table_share_changed: { icon: '🧾', phrase: (e) => `share of a receipt item${e ? ` on ${e}` : ''} changed` },
  proposal_auto_applied: { icon: '⚡', phrase: (e) => `auto-applied${e ? ` "${e}"` : ' a suggested change'} from their own upload` },
}

export interface RenderedActivity {
  icon: string
  /** Full sentence, e.g. `Alex added the expense "Ramen dinner"`. */
  text: string
  actorName: string
}

/**
 * Render one activity_feed row into a human-readable line. Unknown verbs
 * (e.g. rows written by newer code) degrade to `<actor> <verb>`.
 */
export function renderActivity(entry: ActivityFeedEntry, actorName: string, nameOf?: (userId: string) => string | null | undefined): RenderedActivity {
  const entity = (entry.entity ?? null) as ActivityEntity | null
  const label = entity?.label ?? null
  // Written by the scheduled job (auto_decide_question): no actor, flagged auto.
  const meta = entry.metadata && typeof entry.metadata === 'object' && !Array.isArray(entry.metadata) ? (entry.metadata as Record<string, unknown>) : null
  if (entry.verb === 'poll_closed' && meta?.auto === true) {
    const winner = typeof meta.decided_option_title === 'string' && meta.decided_option_title ? meta.decided_option_title : null
    const text = `${label ? `"${label}"` : 'A question'} was decided automatically when answers closed${winner ? `: ${winner}` : ''}`
    return { icon: '🏁', text, actorName }
  }
  // "Tim added Sam to the trip": the row is written by the person who added (actor) with the ADDED
  // person's id in entity.id and their role in the label. A person joining themselves keeps "joined the trip".
  if (entry.verb === 'participant_joined' && entity?.id && entry.actor && entity.id !== entry.actor) {
    const added = nameOf?.(entity.id)
    return { icon: '🎉', text: `${actorName} added ${added || 'someone'} to the trip`, actorName }
  }
  // "Tim's share of Bread on Pizza night went up from £1.00 to £2.00 because someone wasn't there". The actor is whoever caused the
  // change (or nobody for the daily job), so the sentence is about the person whose share moved, not the actor.
  if (entry.verb === 'receipt_table_share_changed') {
    const who = typeof meta?.user_id === 'string' ? nameOf?.(meta.user_id) : null
    const line = typeof meta?.line === 'string' && meta.line ? meta.line : 'an item'
    const from = typeof meta?.from === 'number' ? meta.from : null
    const to = typeof meta?.to === 'number' ? meta.to : null
    const cur = typeof meta?.currency === 'string' && meta.currency ? meta.currency : null
    const owner = who ? `${who}'s share` : 'A share'
    let change = 'changed'
    if (from != null && to != null && cur) {
      change = `${to > from ? 'went up' : 'went down'} from ${formatMoneyExact(from, cur)} to ${formatMoneyExact(to, cur)}`
    }
    const reason = to != null && from != null && to > from ? " because someone wasn't there" : ''
    return { icon: '🧾', text: `${owner} of ${line}${label ? ` on ${label}` : ''} ${change}${reason}`, actorName }
  }
  const template = VERB_TEMPLATES[entry.verb as ActivityVerb]
  if (!template) {
    // A verb this version does not know (written by newer code): never show the raw name.
    return { icon: '•', text: 'Something changed on the trip', actorName }
  }
  return { icon: template.icon, text: `${actorName} ${template.phrase(label)}`, actorName }
}

// ---------------------------------------------------------------------------
// Notification kind vocabulary (organizer "Emails" panel — human-readable
// labels for `notifications.kind`, the sent/skipped chase log written by
// the auto-chase edge function). A different table/shape than activity_feed
// above (no actor, recipient-centric instead), but the same "human-readable
// vocabulary" concern, so it lives alongside VERB_TEMPLATES rather than in
// a separate file.
// ---------------------------------------------------------------------------

export interface NotificationKindInfo {
  icon: string
  /** Human-readable label, e.g. "Overdue action". */
  label: string
}

const NOTIFICATION_KIND_LABELS: Record<string, NotificationKindInfo> = {
  action_due_7d: { icon: '📅', label: 'To-do due in 7 days' },
  action_due_1d: { icon: '⏰', label: 'To-do due tomorrow' },
  overdue_action: { icon: '🚨', label: 'Overdue to-do' },
  unclaimed_items: { icon: '🧾', label: 'Expense items to claim' },
  unfilled_order: { icon: '🎿', label: 'Question not answered (own choice)' },
  unvoted_poll: { icon: '❓', label: 'Question not answered' },
  pending_rsvp: { icon: '📝', label: 'Are you coming? reminder' },
  conditional_date_arrived: { icon: '⏳', label: 'Not sure: follow-up' },
  waitlist_offer: { icon: '🎟️', label: 'A place was offered from the waitlist' },
  unpaid_settlement: { icon: '💸', label: 'Payment reminder' },
  unconfirmed_settlement: { icon: '🤝', label: 'Payment confirmation reminder' },
  payment_paid_notice: { icon: '💸', label: 'Payment received? (sent right away)' },
  payment_confirmed_notice: { icon: '🤝', label: 'Payment confirmed (sent right away)' },
  payment_reask_notice: { icon: '🔁', label: 'Payment check again (sent right away)' },
  payment_retracted_notice: { icon: '↩️', label: 'Payment not paid yet (sent right away)' },
  payment_disputed_notice: { icon: '⚠️', label: 'Payment not received (sent right away)' },
  t30_no_transport: { icon: '✈️', label: 'No transport booked yet' },
  t14_missing_arrival: { icon: '🛬', label: 'Missing arrival details' },
  t1_checkin: { icon: '🛫', label: 'Flight check-in reminder' },
  decision: { icon: '✅', label: 'We have an answer' },
  digest: { icon: '📧', label: 'Daily email' },
  receipt_table: { icon: '🧾', label: 'Receipt sent to the table' },
  receipt_reminder: { icon: '⏰', label: 'Receipt deadline reminder' },
  receipt_result: { icon: '🧾', label: 'Receipt result (leftovers)' },
}

/**
 * Human-readable label for a `notifications.kind` value. Unknown kinds
 * (e.g. a new kind a future auto-chase change starts writing) degrade to a
 * humanized version of the raw string rather than disappearing silently.
 */
export function describeNotificationKind(kind: string): NotificationKindInfo {
  return NOTIFICATION_KIND_LABELS[kind] ?? { icon: '✉️', label: kind.replace(/_/g, ' ') }
}
