import { useCallback } from 'react'
import { useAuth } from '../../../hooks/useAuth'
import { useLogActivity, type ActivityFeedEntry } from '../../../lib/queries/useActivityFeed'
import type { IconName } from '../../../components/ui/Icon'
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
  | 'expense_edited'
  | 'expense_deleted'
  | 'expense_reitemised'
  | 'receipt_sent_to_table'
  | 'receipt_claims_set'
  | 'receipt_claims_done'
  | 'receipt_claims_not_there'
  | 'receipt_claims_undone'
  | 'receipt_deadline_set'
  | 'receipt_deadline_extended'
  | 'receipt_deadline_shortened'
  | 'receipt_deadline_applied'
  | 'receipt_leftovers_shared'
  | 'receipt_reopened'
  | 'froze_settlement'
  | 'unfroze_settlement'
  | 'waitlist_offered'
  | 'role_changed'
  | 'participant_left'
  | 'trip_archived'
  | 'trip_unarchived'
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
  | 'booking_deleted'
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
  icon: IconName
  /** (entityLabel) => phrase after the actor's name. */
  phrase: (entityLabel: string | null) => string
}

const VERB_TEMPLATES: Record<ActivityVerb, VerbTemplate> = {
  rsvp_changed: { icon: 'person', phrase: (e) => `updated their reply to Are you coming?${e ? `: ${e}` : ''}` },
  confirmations_reset: { icon: 'refresh', phrase: (e) => `reset replies to Are you coming?${e ? ` (${e} cleared)` : ''}` },
  vote_cast: { icon: 'question', phrase: (e) => `answered${e ? ` "${e}"` : ' a question'}` },
  poll_closed: { icon: 'flag', phrase: (e) => `closed the question${e ? ` "${e}"` : ''}` },
  decision_reopened: { icon: 'undo', phrase: (e) => `reopened the question${e ? ` "${e}"` : ''}` },
  question_deleted: { icon: 'delete', phrase: (e) => `deleted the question${e ? ` "${e}"` : ''}` },
  option_added: { icon: 'idea', phrase: (e) => `added the option${e ? ` "${e}"` : ''}` },
  option_suggested: { icon: 'idea', phrase: (e) => `suggested${e ? ` "${e}"` : ' an option'}` },
  expense_added: { icon: 'money', phrase: (e) => (e ? `added the expense "${e}"` : 'added an expense') },
  // Never an amount or anything else about the expense: its name only, as "added" has always said it.
  expense_edited: { icon: 'money', phrase: (e) => (e ? `edited the expense "${e}"` : 'edited an expense') },
  expense_deleted: { icon: 'delete', phrase: (e) => (e ? `deleted the expense "${e}"` : 'deleted an expense') },
  expense_reitemised: { icon: 'receipt', phrase: (e) => `changed the items on${e ? ` "${e}"` : ' a receipt'}` },
  receipt_sent_to_table: { icon: 'receipt', phrase: (e) => `asked people to pick their items on${e ? ` "${e}"` : ' a receipt'}` },
  receipt_claims_set: { icon: 'receipt', phrase: (e) => `updated who had what on${e ? ` "${e}"` : ' a receipt'}` },
  receipt_claims_done: { icon: 'done', phrase: (e) => `finished picking items on${e ? ` "${e}"` : ' a receipt'}` },
  receipt_claims_not_there: { icon: 'person', phrase: (e) => `said they weren't there for${e ? ` "${e}"` : ' a receipt'}` },
  receipt_claims_undone: { icon: 'undo', phrase: (e) => `is picking items again on${e ? ` "${e}"` : ' a receipt'}` },
  receipt_deadline_set: { icon: 'clock', phrase: (e) => `set a new time to pick items on${e ? ` "${e}"` : ' a receipt'}` },
  receipt_deadline_extended: { icon: 'clock', phrase: (e) => `gave more time to pick items on${e ? ` "${e}"` : ' a receipt'}` },
  receipt_deadline_shortened: { icon: 'clock', phrase: (e) => `gave less time to pick items on${e ? ` "${e}"` : ' a receipt'}` },
  receipt_deadline_applied: { icon: 'flag', phrase: (e) => `closed item picking on${e ? ` "${e}"` : ' a receipt'}` },
  receipt_leftovers_shared: { icon: 'receipt', phrase: (e) => `shared out the unpicked items on${e ? ` "${e}"` : ' a receipt'}` },
  receipt_reopened: { icon: 'undo', phrase: (e) => `reopened item picking on${e ? ` "${e}"` : ' a receipt'}` },
  froze_settlement: { icon: 'swap', phrase: () => 'froze the balances to settle up' },
  unfroze_settlement: { icon: 'undo', phrase: () => 'unfroze the balances' },
  // The person these three are about is in entity.id, not in the label: renderActivity names them.
  waitlist_offered: { icon: 'ticket', phrase: () => 'offered a place from the waitlist' },
  role_changed: { icon: 'person', phrase: () => 'changed who organises the trip' },
  participant_left: { icon: 'person', phrase: () => 'left the trip' },
  trip_archived: { icon: 'flag', phrase: () => 'archived the trip' },
  trip_unarchived: { icon: 'undo', phrase: () => 'took the trip out of the archive' },
  settlement_confirmed: { icon: 'swap', phrase: (e) => `confirmed a payment${e ? ` (${e})` : ''}` },
  settlement_marked_paid: { icon: 'swap', phrase: (e) => `recorded a payment as sent${e ? ` (${e})` : ''}` },
  settlement_duplicate_removed: { icon: 'delete', phrase: (e) => `removed a payment that looked the same as another${e ? ` (${e})` : ''}` },
  settlement_recorded_on_behalf: { icon: 'check', phrase: (e) => `recorded a payment as settled on someone's behalf${e ? ` (${e})` : ''}` },
  settlement_confirmed_by_email: { icon: 'mail', phrase: (e) => `confirmed receipt by email${e ? ` (${e})` : ''}` },
  settlement_receipt_disputed: { icon: 'warning', phrase: (e) => `says they haven't received a payment${e ? ` (${e})` : ''}` },
  settlement_receipt_requested: { icon: 'mail', phrase: (e) => `emailed a receipt confirmation request${e ? ` (${e})` : ''}` },
  settlement_re_asked: { icon: 'refresh', phrase: (e) => `asked for a payment to be checked again${e ? ` (${e})` : ''}` },
  settlement_retracted: { icon: 'undo', phrase: (e) => `took back a sent payment${e ? ` (${e})` : ''}` },
  booking_added: { icon: 'receipt', phrase: (e) => `marked${e ? ` "${e}"` : ' an item'} as booked` },
  booking_updated: { icon: 'receipt', phrase: (e) => `updated the booking details${e ? ` for "${e}"` : ''}` },
  booking_deleted: { icon: 'delete', phrase: (e) => `deleted the booking${e ? ` "${e}"` : ''}` },
  event_added: { icon: 'plan', phrase: (e) => `added${e ? ` "${e}"` : ' something'} to the plan` },
  event_updated: { icon: 'plan', phrase: (e) => `updated${e ? ` "${e}"` : ' something'} on the plan` },
  proposal_applied: { icon: 'check', phrase: (e) => `approved suggested changes${e ? ` (${e})` : ''}` },
  checklist_added: { icon: 'todos', phrase: (e) => `added${e ? ` "${e}"` : ' an item'} to the to-dos` },
  checklist_completed: { icon: 'done', phrase: (e) => `marked${e ? ` "${e}"` : ' a to-do'} done` },
  nudge_drafted: { icon: 'bell', phrase: (e) => `drafted a reminder${e ? ` to ${e}` : ''}` },
  chase_settings_updated: { icon: 'tools', phrase: () => 'updated the reminder settings' },
  status_changed: { icon: 'flag', phrase: (e) => `moved the trip${e ? ` to "${e}"` : ' forward'}` },
  participant_joined: { icon: 'person-add', phrase: (e) => `joined the trip${e ? ` as ${e}` : ''}` },
  milestone_materialized: { icon: 'pin', phrase: (e) => `put${e ? ` "${e}"` : ' a date-based milestone'} on the plan` },
  // Rendered by renderActivity (needs the row's metadata); this is only the fallback when the metadata is missing.
  receipt_table_share_changed: { icon: 'receipt', phrase: (e) => `share of a receipt item${e ? ` on ${e}` : ''} changed` },
  proposal_auto_applied: { icon: 'done', phrase: (e) => `auto-applied${e ? ` "${e}"` : ' a suggested change'} from their own upload` },
}

/** "put Sam down as going", for a reply an organiser wrote for somebody. */
function putDownPhrase(who: string, status: string | null): string {
  if (status === 'waitlist') return `put ${who} down for the waitlist`
  const word = status === 'confirmed' ? 'going' : status === 'interested' ? 'not sure' : status === 'declined' ? 'not going' : null
  return word ? `put ${who} down as ${word}` : `put down a reply for ${who}`
}

export interface RenderedActivity {
  /** A meaning from the one icon set: draw it with <Icon name={icon} />. */
  icon: IconName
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
    return { icon: 'flag', text, actorName }
  }
  // An organiser wrote down somebody else's reply (`set_reply_for` puts that person in `metadata.for`; `entity.label` is the stored status).
  if (entry.verb === 'rsvp_changed' && typeof meta?.for === 'string') {
    const who = nameOf?.(meta.for) || 'someone'
    return { icon: 'person', text: `${actorName} ${putDownPhrase(who, label)}`, actorName }
  }
  // "Tim added Sam to the trip": the row is written by the person who added (actor) with the ADDED
  // person's id in entity.id and their role in the label. A person joining themselves keeps "joined the trip".
  if (entry.verb === 'participant_joined' && entity?.id && entry.actor && entity.id !== entry.actor) {
    const added = nameOf?.(entity.id)
    return { icon: 'person-add', text: `${actorName} added ${added || 'someone'} to the trip`, actorName }
  }
  // "Added a new question" is stored as option_added on the section, like an idea added to one: the flag (or the assistant, whose section rows are only
  // ever new questions) tells them apart, and a page from before this still reads the verb it knows.
  if (entry.verb === 'option_added' && entity?.type === 'section' && (meta?.question === true || meta?.via === 'assistant')) {
    return { icon: 'question', text: `${actorName} asked ${label ? `the question "${label}"` : 'a question'}`, actorName }
  }
  // Undo of a deleted expense is written as expense_added, flagged restored.
  if (entry.verb === 'expense_added' && meta?.restored === true) {
    return { icon: 'undo', text: `${actorName} put back ${label ? `the expense "${label}"` : 'an expense'}`, actorName }
  }
  // The daily job closes a receipt with nobody as the actor.
  if (entry.verb === 'receipt_deadline_applied' && !entry.actor) {
    return { icon: 'flag', text: `Item picking closed${label ? ` on "${label}"` : ' on a receipt'}`, actorName }
  }
  if ((entry.verb === 'waitlist_offered' || entry.verb === 'role_changed') && entity?.id) {
    const who = nameOf?.(entity.id) || 'someone'
    const text = entry.verb === 'waitlist_offered' ? `${actorName} offered ${who} a place` : label === 'organizer' ? `${actorName} made ${who} an organiser` : `${actorName} removed ${who} as an organiser`
    return { icon: entry.verb === 'waitlist_offered' ? 'ticket' : 'person', text, actorName }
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
    return { icon: 'receipt', text: `${owner} of ${line}${label ? ` on ${label}` : ''} ${change}${reason}`, actorName }
  }
  // A payment the receiver had confirmed, removed (`delete_recorded_payment` writes what it was): the other side learns of it here.
  if (entry.verb === 'settlement_retracted' && meta?.was_status === 'confirmed') {
    // No amount: the feed is read by people who cannot read payments (a site admin who is not on the trip).
    return { icon: 'delete', text: `${actorName} removed a payment that had been confirmed${label ? ` (${label})` : ''}`, actorName }
  }
  const template = VERB_TEMPLATES[entry.verb as ActivityVerb]
  if (!template) {
    // A verb this version does not know (written by newer code): never show the raw name.
    return { icon: 'info', text: 'Something changed on the trip', actorName }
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
  icon: IconName
  /** Human-readable label, e.g. "Overdue action". */
  label: string
}

const NOTIFICATION_KIND_LABELS: Record<string, NotificationKindInfo> = {
  action_due_7d: { icon: 'plan', label: 'To-do due in 7 days' },
  action_due_1d: { icon: 'clock', label: 'To-do due tomorrow' },
  overdue_action: { icon: 'warning', label: 'To-do past its date' },
  unclaimed_items: { icon: 'receipt', label: 'Receipt items not picked yet' },
  unfilled_order: { icon: 'question', label: 'Question not answered (own choice)' },
  unvoted_poll: { icon: 'question', label: 'Question not answered' },
  pending_rsvp: { icon: 'person', label: 'Are you coming? reminder' },
  conditional_date_arrived: { icon: 'clock', label: 'Not sure: follow-up' },
  waitlist_offer: { icon: 'ticket', label: 'A place was offered from the waitlist' },
  unpaid_settlement: { icon: 'swap', label: 'Payment reminder' },
  unconfirmed_settlement: { icon: 'swap', label: 'Payment confirmation reminder' },
  payment_paid_notice: { icon: 'swap', label: 'Payment received? (sent right away)' },
  payment_confirmed_notice: { icon: 'swap', label: 'Payment confirmed (sent right away)' },
  payment_reask_notice: { icon: 'refresh', label: 'Payment check again (sent right away)' },
  payment_retracted_notice: { icon: 'undo', label: 'Payment not paid yet (sent right away)' },
  payment_disputed_notice: { icon: 'warning', label: 'Payment not received (sent right away)' },
  t30_no_transport: { icon: 'plane', label: 'No transport booked yet' },
  t14_missing_arrival: { icon: 'arrive', label: 'Missing arrival details' },
  t1_checkin: { icon: 'depart', label: 'Flight check-in reminder' },
  decision: { icon: 'done', label: 'We have an answer' },
  digest: { icon: 'mail', label: 'Daily email' },
  group_update: { icon: 'mail', label: 'Message from an organiser' },
  receipt_table: { icon: 'receipt', label: 'Receipt sent to the table' },
  receipt_reminder: { icon: 'clock', label: 'Receipt deadline reminder' },
  receipt_result: { icon: 'receipt', label: 'Receipt result (leftovers)' },
}

/**
 * Human-readable label for a `notifications.kind` value. Unknown kinds
 * (e.g. a new kind a future auto-chase change starts writing) read as
 * "Reminder": listed, but never by their stored key.
 */
export function describeNotificationKind(kind: string): NotificationKindInfo {
  return NOTIFICATION_KIND_LABELS[kind] ?? { icon: 'mail', label: 'Reminder' }
}
