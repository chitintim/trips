/**
 * propose_rsvp: MY answer to "Are you coming?" (the reply chooser, StatusModal). Executor: saveConfirmation(), the write the
 * chooser makes. The capacity, waitlist and standing rules are the shared ones (rsvpStanding / capacityRule), so the card says
 * what the database will store. "If X comes" and "by a date" replies are made on the chooser itself.
 */
import { z } from 'npm:zod@3'
import { decideConfirm, toRulePeople } from '../../../_shared/todos/deps/capacityRule.ts'
import { confirmationDeadlineDate, joinBlockedByWaitlist, PLACE_HELD_TEXT, rsvpStatusWords, tripPlaces } from '../../../_shared/todos/deps/rsvpStanding.ts'
import { tripToday, tripZone } from '../../../_shared/time/tripToday.ts'
import { dateWords, loadData } from '../read/shared.ts'
import { refuse, type ToolCtx, type ToolModule, type ToolResult } from '../types.ts'
import type { RsvpBasis, RsvpParams, RsvpPreview } from './cards.ts'
import { baseBasis, FINISHED_MESSAGE, gate, parseInput, storeProposal, tripState } from './common.ts'

const Input = z.object({ answer: z.enum(['in', 'out', 'maybe']) }).strict()

export const rsvpSchema = {
  type: 'object',
  properties: {
    answer: { type: 'string', enum: ['in', 'out', 'maybe'], description: '"in" = I\'m in; "out" = can\'t make it (also cancels if they were going); "maybe" = not sure yet, just thinking it over.' },
  },
  required: ['answer'],
  additionalProperties: false,
}

const openReply = 'Offer open_screen with target "rsvp".'

async function run(raw: unknown, ctx: ToolCtx): Promise<ToolResult> {
  // 'money' scope: someone who said no (or cancelled) may still change their reply. Removed people may not.
  const blocked = gate(ctx, 'money')
  if (blocked) return blocked
  const parsed = parseInput(Input, raw)
  if (!parsed.ok) return parsed.result
  const answer = parsed.data.answer
  const state = await tripState(ctx)
  if (state.finished) return refuse(FINISHED_MESSAGE)
  if (!state.confirmationEnabled) return refuse('This trip is not tracking replies to "Are you coming?", so there is nothing to answer.')
  const data = await loadData(ctx)
  if (!data) return refuse('I could not read the trip just now. Try again in a moment.')
  const me = data.participants.find((p) => p.user_id === ctx.userId)
  if (!me) return refuse("You're no longer on this trip. An organiser can add you back.")
  const trip = data.trip as typeof data.trip & { capacity_limit?: number | null; confirmation_deadline?: string | null }
  const current = me.confirmation_status ?? 'pending'

  if (current === 'confirmed' && answer === 'in') return refuse("You're already down as going.")
  if (current === 'confirmed' && answer === 'maybe') return refuse(`You're down as going. The only change from there is to cancel your place ("out"), which the person must ask for. ${openReply}`)
  if ((current === 'declined' || current === 'cancelled') && answer === 'out') return refuse("You're already down as not coming.")
  if (current === 'interested' && answer === 'maybe') return refuse("You're already down as not sure.")

  const places = tripPlaces({ confirmation_enabled: true, confirmation_deadline: trip.confirmation_deadline ?? null, capacity_limit: trip.capacity_limit ?? null }, data.participants)
  let waitlist = false
  if (answer === 'in') {
    if (joinBlockedByWaitlist(current, places)) return refuse(PLACE_HELD_TEXT)
    waitlist = !decideConfirm({ capacity: trip.capacity_limit, trackingOn: true, people: toRulePeople(data.participants), actorId: ctx.userId, now: ctx.now.getTime() }).mayConfirm
    if (waitlist && current === 'waitlist') return refuse("You're already on the waitlist and no place is free for you yet.")
  }
  const status: RsvpParams['status'] = answer === 'in' ? 'confirmed' : answer === 'maybe' ? 'interested' : current === 'confirmed' ? 'cancelled' : 'declined'
  const deadline = confirmationDeadlineDate(trip.confirmation_deadline, tripZone(trip))

  const params: RsvpParams = { answer, status, user_id: ctx.userId }
  const preview: RsvpPreview = {
    previous_label: rsvpStatusWords(current),
    will_waitlist: waitlist,
    reply_by_label: deadline ? dateWords(deadline) ?? deadline : null,
    reply_by_passed: deadline !== null && deadline < tripToday(trip, ctx.now),
  }
  const basis: RsvpBasis = { ...baseBasis(ctx, state), previous_status: current, will_waitlist: waitlist }
  return storeProposal(ctx, { kind: 'rsvp', params, preview, basis, requires: 'review' })
}

export const proposeRsvp: ToolModule = {
  name: 'propose_rsvp',
  description:
    'Suggest recording the PERSON\'S OWN reply to "Are you coming?" ("I\'m in", "can\'t make it", "put me down as maybe"). Never for someone else: for that use open_screen with target "people". "If X comes" or "I\'ll know by Friday" replies are made on the reply screen (target "rsvp"). Nothing changes until they approve the card.',
  statusLabel: 'Preparing your reply…',
  inputSchema: rsvpSchema,
  run,
}
