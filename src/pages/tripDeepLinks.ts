/**
 * `?open=` deep-link targets for TripDetail.
 *
 * Every link the to-dos engine emits (`DEEP_LINKS` in lib/todos/copy.ts, plus
 * the older `travel-details` / `actions` links) is parsed here into an
 * `OpenTarget`, and `planDeepLink` turns a target plus a small read-only view
 * of the trip's data into a `DeepLinkPlan`: which space to show, which sheet
 * to open, or (for stale / unknown ids) a soft landing on Today with a toast.
 *
 * Both functions are pure so the whole routing table is unit-testable without
 * mounting TripDetail (which needs a router + query-client tree). TripDetail
 * only has to apply the plan to its own state.
 */

import { HELD_CONFIRM_ALONE, HELD_DISPUTED_ALONE } from '../features/expenses/lib/heldWords'

export type SpaceId = 'today' | 'plan' | 'money' | 'people'

export const SPACE_IDS: readonly SpaceId[] = ['today', 'plan', 'money', 'people']

/**
 * The space named by the address (`/:tripId/:space?`). No segment means Today; an unknown segment returns `null` so
 * the page can send the person to the trip's Today instead of showing a blank screen.
 */
export function spaceFromParam(param: string | null | undefined): SpaceId | null {
  if (!param) return 'today'
  const id = param.toLowerCase()
  return (SPACE_IDS as readonly string[]).includes(id) ? (id as SpaceId) : null
}

/** The path (inside the router's base) for a space of a trip: Today is the bare trip address. */
export function spacePath(tripId: string, space: SpaceId): string {
  return space === 'today' ? `/${tripId}` : `/${tripId}/${space}`
}

/**
 * Sheets that are safe to reopen after a refresh because they only show things (nothing typed that would be lost).
 * Every other `?sheet=` value is dropped on load.
 */
export const REOPENABLE_SHEETS = ['console', 'recap', 'todos'] as const
export type ReopenableSheet = (typeof REOPENABLE_SHEETS)[number]

/** The `?sheet=` value of a search string, when it is one that may reopen after a refresh. */
export function reopenableSheetFromSearch(search: string): ReopenableSheet | null {
  const value = new URLSearchParams(search).get('sheet')
  return value && (REOPENABLE_SHEETS as readonly string[]).includes(value) ? (value as ReopenableSheet) : null
}

export type OpenTarget =
  | { kind: 'todos' }
  | { kind: 'rsvp' }
  | { kind: 'question'; id: string }
  | { kind: 'answer-all' }
  | { kind: 'todo'; id: string }
  | { kind: 'bring'; id: string }
  | { kind: 'settle' }
  | { kind: 'payment'; id: string }
  | { kind: 'travel-details' }
  | { kind: 'item'; id: string }
  | { kind: 'claim'; id: string }
  | { kind: 'setup' }
  | { kind: 'waitlist' }
  | { kind: 'people' }
  | { kind: 'decide'; id: string }
  | { kind: 'book'; id: string }
  | { kind: 'actions'; segment: 'actions' | 'bring' }
  /** Opens the trip assistant (chat). */
  | { kind: 'ask' }
  /** One expense, open to read on Money. */
  | { kind: 'expense'; id: string }
  /** Profile, at the email choices. */
  | { kind: 'emails' }

/** Values that carry an id after a colon: `question:<id>` etc. */
const ID_KINDS = ['question', 'todo', 'bring', 'payment', 'item', 'claim', 'decide', 'book', 'expense'] as const
type IdKind = (typeof ID_KINDS)[number]

const BARE_KINDS: Record<string, OpenTarget> = {
  todos: { kind: 'todos' },
  rsvp: { kind: 'rsvp' },
  'answer-all': { kind: 'answer-all' },
  settle: { kind: 'settle' },
  'travel-details': { kind: 'travel-details' },
  setup: { kind: 'setup' },
  waitlist: { kind: 'waitlist' },
  people: { kind: 'people' },
  ask: { kind: 'ask' },
  emails: { kind: 'emails' },
  // Older links (action notes, emails sent before the to-dos engine).
  actions: { kind: 'actions', segment: 'actions' },
  // The whole grouped To-dos sheet (Today's "All to-dos" row, emails, the console).
  'todos-all': { kind: 'actions', segment: 'actions' },
  'actions-bring': { kind: 'actions', segment: 'bring' },
}

/** Resolves a raw `?open=` value to its target, or `null` for an absent/unrecognised/malformed value. */
export function resolveOpenParam(value: string | null | undefined): OpenTarget | null {
  if (!value) return null
  const bare = BARE_KINDS[value]
  if (bare) return { ...bare } as OpenTarget

  const colon = value.indexOf(':')
  if (colon <= 0) return null
  const kind = value.slice(0, colon)
  const id = value.slice(colon + 1).trim()
  if (!id || !(ID_KINDS as readonly string[]).includes(kind)) return null
  return { kind: kind as IdKind, id } as OpenTarget
}

/** Inverse of `resolveOpenParam`: the `?open=` value for a target (no leading `?open=`). */
export function formatOpenParam(target: OpenTarget): string {
  switch (target.kind) {
    case 'actions':
      return target.segment === 'bring' ? 'actions-bring' : 'actions'
    case 'question':
    case 'todo':
    case 'bring':
    case 'payment':
    case 'item':
    case 'claim':
    case 'decide':
    case 'book':
    case 'expense':
      return `${target.kind}:${target.id}`
    default:
      return target.kind
  }
}

/**
 * `search` with the one-shot deep-link params (`open`, `tab`) removed (the `sheet` param is NOT one-shot: it names the
 * open sheet and is managed by the shared Modal), as a
 * query string with no leading `?` (empty when nothing is left). Other params
 * are preserved.
 */
export function stripDeepLinkParams(search: string): string {
  const params = new URLSearchParams(search)
  params.delete('open')
  params.delete('tab')
  return params.toString()
}

// ---------------------------------------------------------------------------
// Routing
// ---------------------------------------------------------------------------

/** Read-only facts about the trip that routing needs. Build it from the to-dos snapshot. */
export interface DeepLinkContext {
  userId: string | null
  isOrganizer: boolean
  /** The viewer has a participant row (RSVP sheet needs one). */
  isParticipant: boolean
  tripFinished: boolean
  participantCount: number
  sections: ReadonlyArray<{ id: string; status: string | null; hasLiveOptions: boolean }>
  /** Section ids of the viewer's current "answer" to-dos, in to-do order. */
  answerSectionIds: ReadonlyArray<string>
  actionIds: ReadonlySet<string>
  checklistIds: ReadonlySet<string>
  settlements: ReadonlyArray<{ id: string; from_user_id: string; to_user_id: string; status: string | null; receipt_disputed_at?: string | null }>
  /** What the viewer may be asked to pay (`payGate`): a payment link opens "Mark as paid" only on its "yes", and waits while it is unknown. */
  // (spelled out, not imported: a server test runs this file, and cannot load what the gate's types lead to)
  gate: { kind: 'unknown' | 'nothing' | 'held' | 'onHold' | 'pay'; rows?: ReadonlyArray<{ listedId: string | null }> }
  expenses: ReadonlyArray<{ id: string; claimCode: string | null; /** Who paid: the payer's claim link opens on "Who had what". */ paidBy?: string | null }>
  /** Timeline event ids and option ids (what `item:` can point at). */
  itemIds: ReadonlySet<string>
  /** Every option with its question and whether it is already booked (legacy status or a live booking). `book:` needs it. */
  options: ReadonlyArray<{ id: string; sectionId: string; booked: boolean }>
  /** Section ids that are Own choice (nothing to book). */
  ownChoiceSectionIds: ReadonlySet<string>
  /** The trip assistant is switched on for this trip. Absent or unknown counts as on (fail open); `false` makes `?open=ask` do nothing. */
  chatEnabled?: boolean
}

export type DeepLinkSheet =
  | { sheet: 'rsvp' }
  | { sheet: 'answer'; sectionIds: string[] }
  | { sheet: 'actions'; segment: 'actions' | 'bring'; highlightId?: string }
  | { sheet: 'travel-details' }
  | { sheet: 'mark-paid'; settlementId: string }
  /** Not yet known whether this person may be asked to pay: Money shows its own waiting or "couldn't load" state and the link is kept until it is known. */
  | { sheet: 'payment-wait' }
  | { sheet: 'confirm-payment'; settlementId: string }
  | { sheet: 'plan-item'; id: string }
  | { sheet: 'plan-question'; id: string }
  /** Organiser: open the question's Manage sheet straight into Decide (`decide`) or Mark booked (`book`). */
  | { sheet: 'manage-question'; id: string; mode: 'decide' | 'book'; optionId?: string }
  | { sheet: 'settle-up' }
  | { sheet: 'claim'; code: string; /** The payer lands on "Who had what" (to send to the table or sort out the rest). */ assign?: boolean }
  | { sheet: 'add-participant' }
  | { sheet: 'add-to-plan'; asQuestion?: boolean }
  | { sheet: 'scroll-todos' }
  | { sheet: 'ask' }
  | { sheet: 'expense'; id: string }
  | { sheet: 'emails' }

export interface DeepLinkPlan {
  space: SpaceId
  open?: DeepLinkSheet
  /** Soft-failure message: shown as a brief toast. */
  toast?: string
  /** A place on the space to land on (People scrolls to '#waitlist'). */
  hash?: string
  /** What the link names is not in what was read (Money says so itself): not to be believed of a saved copy. */
  missing?: boolean
}

/** Shown in place of "it isn't there" while what is on screen is a saved copy and there is no signal. */
export const NEEDS_SIGNAL_TOAST = "That needs signal."

/** Shown when a link points at something that no longer exists, or the data never loaded. */
export const DEEP_LINK_GONE_TOAST = "That's no longer available."

export const DEEP_LINK_TOASTS = {
  question: DEEP_LINK_GONE_TOAST,
  noAnswers: "You're all set. Nothing needs your answer.",
  todo: "That to-do isn't on the list any more.",
  bring: "That bring-list item isn't on the list any more.",
  payment: "That payment isn't there any more.",
  claim: "That receipt isn't there any more.",
  claimClosed: "That receipt isn't open for picking items yet.",
  item: "That item isn't on the plan any more.",
  rsvp: "You're not on this trip's list of who's coming.",
  /** decide: / book: for a question already decided / option already booked (or book: from a viewer who can't manage the trip). */
  organiserGone: DEEP_LINK_GONE_TOAST,
} as const

/**
 * Should a pending `?open=` target keep waiting? `?open=ask` waits for the assistant's availability so a
 * switched-off trip never flashes the sheet. An error or missing function ends the wait (loading is false), so it still opens.
 */
export function deepLinkMustWait(target: OpenTarget, state: { chatLoading: boolean }): boolean {
  return target.kind === 'ask' && state.chatLoading
}

const soft = (toast: string): DeepLinkPlan => ({ space: 'today', toast })

/**
 * Plan used when the trip's data can't be loaded (error or timeout) so the
 * normal table can't be consulted. A link must never fail silently: land on
 * Today and say so. `todos` still just scrolls to the card.
 */
export function fallbackDeepLinkPlan(target: OpenTarget): DeepLinkPlan {
  if (target.kind === 'todos') return { space: 'today', open: { sheet: 'scroll-todos' } }
  // Neither needs the trip's data: Money reads the expense itself, and Profile is the person's own.
  if (target.kind === 'expense') return { space: 'money', open: { sheet: 'expense', id: target.id } }
  if (target.kind === 'emails') return { space: 'today', open: { sheet: 'emails' } }
  return soft(DEEP_LINK_GONE_TOAST)
}

/** A payment's link needs only the payments and the viewer's gate, so it waits for nothing else on the trip. */
export function planPaymentLink(id: string, ctx: Pick<DeepLinkContext, 'userId' | 'gate'> & { settlements: DeepLinkContext['settlements'] | undefined }): DeepLinkPlan {
  // not read yet, or not to be had: unknown is not "no", so nothing is opened that asks for money
  if (!ctx.settlements || ctx.gate.kind === 'unknown') return { space: 'money', open: { sheet: 'payment-wait' } }
  const st = ctx.settlements.find((s) => s.id === id)
  if (!st) return { space: 'money', open: { sheet: 'settle-up' }, toast: DEEP_LINK_TOASTS.payment }
  // The payer marks a suggested payment as paid in the MarkPaid sheet.
  if (st.from_user_id === ctx.userId && st.status === 'suggested') {
    if (ctx.gate.kind === 'held') {
      // nothing to pay yet: the thing to do is answer the payment that is waiting for them
      const waiting = ctx.settlements.find((s) => s.to_user_id === ctx.userId && s.status === 'marked_paid' && !s.receipt_disputed_at)
      if (waiting) return { space: 'money', open: { sheet: 'confirm-payment', settlementId: waiting.id }, toast: HELD_CONFIRM_ALONE }
      return { space: 'money', open: { sheet: 'settle-up' }, toast: HELD_DISPUTED_ALONE }
    }
    // on hold, or the list has changed: Settle up says why, and there is no "Mark as paid"
    if (ctx.gate.kind !== 'pay' || !ctx.gate.rows?.some((r) => r.listedId === st.id)) return { space: 'money', open: { sheet: 'settle-up' } }
    return { space: 'money', open: { sheet: 'mark-paid', settlementId: st.id } }
  }
  // The receiver's "confirm" opens its confirm step directly.
  if (st.to_user_id === ctx.userId && st.status === 'marked_paid') {
    return { space: 'money', open: { sheet: 'confirm-payment', settlementId: st.id } }
  }
  // Anything else (already settled, or not the viewer's payment) lives on Settle up.
  return { space: 'money', open: { sheet: 'settle-up' } }
}

/** Where a parsed `?open=` target lands, given the current data. Pure; unknown/stale ids fail soft to Today + toast. */
export function planDeepLink(target: OpenTarget, ctx: DeepLinkContext): DeepLinkPlan {
  switch (target.kind) {
    case 'todos':
      return { space: 'today', open: { sheet: 'scroll-todos' } }

    case 'expense':
      return { space: 'money', open: { sheet: 'expense', id: target.id }, ...(ctx.expenses.some((e) => e.id === target.id) ? {} : { missing: true }) }

    case 'emails':
      return { space: 'today', open: { sheet: 'emails' } }

    // The assistant opens over whatever space the person is on; `space` is only the type's required field.
    case 'ask':
      // Switched off for this trip: the link lands on Today and opens nothing.
      return ctx.chatEnabled === false ? { space: 'today' } : { space: 'today', open: { sheet: 'ask' } }

    case 'rsvp':
      return ctx.isParticipant ? { space: 'today', open: { sheet: 'rsvp' } } : soft(DEEP_LINK_TOASTS.rsvp)

    case 'question': {
      const section = ctx.sections.find((s) => s.id === target.id)
      if (!section) return soft(DEEP_LINK_TOASTS.question)
      // A decided / closed / option-less question, or one this person has already
      // answered (or is not asked), has nothing left to answer: show it on the
      // Plan's Questions list, where its card lives (scrolled to and highlighted).
      if (section.status === 'completed' || ctx.tripFinished || !section.hasLiveOptions || !ctx.answerSectionIds.includes(section.id)) return { space: 'plan', open: { sheet: 'plan-question', id: section.id } }
      return { space: 'plan', open: { sheet: 'answer', sectionIds: [section.id] } }
    }

    case 'answer-all': {
      const open = ctx.answerSectionIds.filter((id) => ctx.sections.some((s) => s.id === id))
      if (open.length === 0) return soft(DEEP_LINK_TOASTS.noAnswers)
      return { space: 'plan', open: { sheet: 'answer', sectionIds: [...open] } }
    }

    case 'todo':
      return ctx.actionIds.has(target.id)
        ? { space: 'today', open: { sheet: 'actions', segment: 'actions', highlightId: target.id } }
        : soft(DEEP_LINK_TOASTS.todo)

    case 'bring':
      return ctx.checklistIds.has(target.id)
        ? { space: 'today', open: { sheet: 'actions', segment: 'bring', highlightId: target.id } }
        : soft(DEEP_LINK_TOASTS.bring)

    case 'actions':
      return { space: 'today', open: { sheet: 'actions', segment: target.segment } }

    case 'settle':
      return { space: 'money', open: { sheet: 'settle-up' } }

    case 'payment':
      return planPaymentLink(target.id, ctx)

    case 'claim': {
      const expense = ctx.expenses.find((e) => e.id === target.id)
      if (!expense) return soft(DEEP_LINK_TOASTS.claim)
      if (!expense.claimCode) return { space: 'money', toast: DEEP_LINK_TOASTS.claimClosed }
      return { space: 'money', open: { sheet: 'claim', code: expense.claimCode, ...(expense.paidBy && expense.paidBy === ctx.userId ? { assign: true } : {}) } }
    }

    case 'travel-details':
      return { space: 'people', open: { sheet: 'travel-details' } }

    case 'item':
      // The Plan owns PlanItemSheet; the shell hands it the id to open.
      return ctx.itemIds.has(target.id) ? { space: 'plan', open: { sheet: 'plan-item', id: target.id } } : soft(DEEP_LINK_TOASTS.item)

    case 'decide': {
      const section = ctx.sections.find((s) => s.id === target.id)
      // Only an organiser can decide. Anyone else following the link lands on the question itself.
      if (!ctx.isOrganizer) return planDeepLink({ kind: 'question', id: target.id }, ctx)
      // Only an Open question can be decided.
      if (!section || section.status === 'completed' || ctx.tripFinished || !section.hasLiveOptions) return soft(DEEP_LINK_TOASTS.organiserGone)
      return { space: 'plan', open: { sheet: 'manage-question', id: section.id, mode: 'decide' } }
    }

    case 'book': {
      const option = ctx.options.find((o) => o.id === target.id)
      const section = option ? ctx.sections.find((s) => s.id === option.sectionId) : undefined
      if (!ctx.isOrganizer || ctx.tripFinished || !option || !section || option.booked || section.status !== 'completed' || ctx.ownChoiceSectionIds.has(section.id)) return soft(DEEP_LINK_TOASTS.organiserGone)
      return { space: 'plan', open: { sheet: 'manage-question', id: section.id, mode: 'book', optionId: option.id } }
    }

    case 'people':
      return { space: 'people' }

    case 'waitlist':
      // The waitlist is a group on People; only an organiser can offer a place.
      return ctx.isOrganizer ? { space: 'people', hash: '#waitlist' } : { space: 'today' }

    case 'setup': {
      if (!ctx.isOrganizer) return { space: 'today' }
      if (ctx.participantCount < 2) return { space: 'today', open: { sheet: 'add-participant' } }
      if (ctx.sections.length === 0) return { space: 'plan', open: { sheet: 'add-to-plan', asQuestion: true } }
      return { space: 'today' }
    }
  }
}
