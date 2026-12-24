/** Card for my reply to "Are you coming?". The capacity and waitlist wording comes from the shared rule, the write is the chooser's. */
import { statusAfterImIn, toRulePeople } from '../../people/lib/capacityRule'
import { joinBlockedByWaitlist, rsvpStatusWords, tripPlaces } from '../../people/lib/rsvpStanding'
import { rsvpOutcomeToast } from '../../people/lib/rsvpOutcome'
import { RSVP_BUTTON_LABELS } from '../../people/lib/rsvpLabels'
import { BOOKED_COSTS_STAND, SHARE_STANDS } from '../../people/lib/rsvpTerms'
import { formatReplyByDate } from '../../people/lib/replyBy'
import { queryKeys } from '../../../lib/queries/queryKeys'
import type { ChatActionEnvelope, RsvpParams } from '../lib/payload'
import type { ActionModule, LiveData } from './types'
import { isNonEmptyStr } from './common'

const p = (a: { params: Record<string, unknown> }) => a.params as unknown as RsvpParams

const ANSWER: Record<RsvpParams['answer'], string> = { in: RSVP_BUTTON_LABELS.in, out: RSVP_BUTTON_LABELS.out, maybe: RSVP_BUTTON_LABELS['cant-say-yet'] }

const meOf = (live: LiveData) => live.participants?.find((x) => x.user_id === live.userId)

/** Would "I'm in" be turned into the waitlist? null = not loaded. */
function willWaitlist(live: LiveData): boolean | null {
  if (!live.trip || !live.participants) return null
  return (
    statusAfterImIn({
      capacity: live.trip.capacity_limit,
      trackingOn: live.trip.confirmation_enabled === true,
      people: toRulePeople(live.participants),
      actorId: live.userId,
      now: (live.now ?? new Date()).getTime(),
    }) === 'waitlist'
  )
}

/** The outcome line of a finished card, from what the database stored. */
export function rsvpDoneText(action: Pick<ChatActionEnvelope, 'params' | 'basis' | 'result'>): string {
  const stored = typeof action.result?.stored === 'string' ? action.result.stored : null
  const t = rsvpOutcomeToast(String(action.params.status), stored, action.basis.previous_status === 'waitlist')
  return t.description ? `${t.message}. ${t.description}` : `${t.message}.`
}

export const rsvpModule: ActionModule = {
  validate(x) {
    return (x.answer === 'in' || x.answer === 'out' || x.answer === 'maybe') && ['confirmed', 'declined', 'cancelled', 'interested'].includes(String(x.status)) && isNonEmptyStr(x.user_id)
  },

  view(action, live) {
    const params = p(action)
    const me = meOf(live)
    const proposed = action.status === 'proposed'
    const current = me?.confirmation_status ?? null
    const waitlist = params.answer === 'in' && proposed && willWaitlist(live) === true
    const deadline = live.trip?.confirmation_deadline ? formatReplyByDate(live.trip.confirmation_deadline, live.trip) : null
    const notes: string[] = []
    const warnings: string[] = []
    if (params.answer === 'in') {
      if (waitlist) warnings.push('The trip is full — you’ll join the waitlist. If a place is offered to you, you’ll have 48 hours to take it.')
      // The reply sheet's one term. The card cannot see what is booked, and the sentence only speaks of what is.
      notes.push(SHARE_STANDS)
    } else if (params.answer === 'out') {
      if (params.status === 'cancelled') warnings.push(`You’re down as going: this cancels your place. ${BOOKED_COSTS_STAND}`)
    } else {
      notes.push(`No commitment. Nothing is booked for you yet.${live.trip?.capacity_limit ? ' If the places fill up, there may not be one left.' : ''}`)
      if (current === 'conditional') notes.push('This replaces what you said you were waiting on.')
    }
    return {
      icon: 'person',
      title: 'Are you coming?',
      rows: [
        { label: 'New reply', value: ANSWER[params.answer] },
        ...(proposed && me ? [{ label: 'Your reply so far', value: rsvpStatusWords(current) }] : []),
        ...(deadline ? [{ label: 'Reply by', value: deadline }] : []),
      ],
      line: `Reply "${ANSWER[params.answer]}"${waitlist ? ' (waitlist)' : ''}`,
      confirmLabel: params.answer === 'in' ? (waitlist ? 'I agree: join the waitlist' : 'I agree: I’m in') : params.status === 'cancelled' ? 'Cancel my place' : 'Send my reply',
      notes,
      warnings,
    }
  },

  recheck(action, live) {
    const params = p(action)
    if (params.user_id !== live.userId) return 'This suggestion was made for a different account.'
    if (live.finished) return 'This trip has finished.'
    if (!live.trip || !live.participants) return null
    if (live.trip.confirmation_enabled !== true) return 'This trip isn’t asking for replies any more.'
    const me = meOf(live)
    if (!me || me.active === false) return 'You’re no longer on this trip.'
    const current = me.confirmation_status ?? 'pending'
    const joined = params.answer === 'in' && current === 'waitlist' && action.basis.previous_status !== 'waitlist'
    if (current !== action.basis.previous_status && (current === params.status || joined)) return 'Your reply is already saved.'
    if (current !== action.basis.previous_status) return 'Your reply has changed since I suggested this.'
    if (params.answer === 'in') {
      if (joinBlockedByWaitlist(current, tripPlaces(live.trip, live.participants))) return 'A free place now goes to the waitlist first.'
      const waitlist = willWaitlist(live)
      if (waitlist !== (action.basis.will_waitlist === true)) return waitlist ? 'The trip is now full: you’d join the waitlist.' : 'A place is free now, so you wouldn’t be on the waitlist.'
    }
    return null
  },

  async execute(action, ctx) {
    const params = p(action)
    const me = meOf(ctx.live())
    if (!me) throw new Error("Couldn't load your reply. Check your connection and try again.")
    // As the chooser does: the note already on the reply stays with it.
    const outcome = await ctx.deps.saveConfirmation({ tripId: ctx.tripId, userId: ctx.userId, status: params.status, note: me.confirmation_note ?? null, conditionalType: 'none' })
    ctx.logActivity({ verb: 'rsvp_changed', entity: { type: 'confirmation', id: ctx.userId, label: params.status } })
    const result = { stored: outcome.status }
    return { result, doneText: rsvpDoneText({ ...action, result }) }
  },

  invalidate(ctx) {
    for (const queryKey of [queryKeys.participants(ctx.tripId), queryKeys.confirmationSummary(ctx.tripId), queryKeys.actions(ctx.tripId)]) void ctx.queryClient.invalidateQueries({ queryKey })
  },
}
