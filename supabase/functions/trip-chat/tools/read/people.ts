/** get_people: who is on the trip, their reply to "Are you coming?" in plain words, and whether they have added travel details. */
import type { ToolModule } from '../types.ts'
import { getMyExtraTravelLegs, getMyTravelEvents, travelEventAirportCode, travelEventDirection, travelEventFlightRef, travelLegSummary } from '../../../_shared/todos/deps/travelDetails.ts'
import type { TimelineEvent } from '../../../_shared/todos/deps/timelineEvent.ts'
import { decideConfirm, placeIsFreeToOffer, toRulePeople } from '../../../_shared/todos/deps/capacityRule.ts'
import { confirmationDeadlineDate, joinBlockedByWaitlist, tripPlaces } from '../../../_shared/todos/deps/rsvpStanding.ts'
import { tripZone } from '../../../_shared/time/tripToday.ts'
import { S, dateWords, failed, loadData, nameOf, readTool, replyWordsFor, timeWords, z } from './shared.ts'
import { wrap } from './questions.ts'
import { boundedResult, offsetOf } from './budget.ts'
import { TOOL_RESULT_BUDGET_CHARS } from '../../toolBudget.ts'

function travelLine(event: TimelineEvent & { event_date?: string; start_time?: string | null }): string {
  const parts = [dateWords(event.event_date ?? null), timeWords(event.start_time ?? null)].filter(Boolean)
  const ref = travelEventFlightRef(event)
  const airport = travelEventAirportCode(event)
  return [parts.join(' '), ref ? `flight ${ref}` : null, airport ? `at ${airport}` : null].filter(Boolean).join(', ') || 'added'
}

function journeyLine(event: TimelineEvent & { event_date?: string; start_time?: string | null }): string {
  const when = travelLine(event)
  const where = travelEventDirection(event) === 'departure' ? 'on the way home' : 'on the way there'
  return `${event.title}: ${when} (${where})`
}

export const getPeopleTool: ToolModule = readTool({
  name: 'get_people',
  description:
    'Who is on the trip: for each person their role (organiser or not), their reply to "Are you coming?" in the app\'s words (Going, Not sure, Not going, No reply yet, On the waitlist) when reply tracking is switched on for the trip, who they are waiting on if they said "if X comes", and whether they have added their arrival and departure details (with the times), when they set off or get home on another day (other_end), and any other journeys they added before or after the trip (other_journeys). Includes counts per reply and, when the trip has a capacity, the places: how many are going, free, held by a waitlist offer and waiting, and whether someone new could join straight away. On a big trip the arrival and departure times are left out and only whether they were added is shown, and the people come in pages (if the answer says truncated, ask again with offset).',
  statusLabel: 'Checking who is coming…',
  access: 'trip',
  inputSchema: S.object({ offset: { type: ['integer', 'null'], description: 'Skip this many people, to see the next page, or null to start at the top' } }),
  schema: z.object({ offset: z.number().int().min(0).nullable().optional() }).passthrough(),
  run: async (args, ctx) => {
    const data = await loadData(ctx)
    if (!data) return failed()
    const tracking = data.trip.confirmation_enabled === true
    const reply = replyWordsFor(data.trip, data.participants, ctx.now)
    // Places, by the database's own capacity rule (capacityRule.ts): only removed people are left out, and a live offer holds a place.
    const rulePeople = toRulePeople(data.participants)
    const now = ctx.now.getTime()
    const newcomer = decideConfirm({ capacity: data.trip.capacity_limit, trackingOn: tracking, people: rulePeople, actorId: '', now })
    let places: Record<string, unknown> | null = null
    if (tracking && newcomer.capacity !== null) {
      const waiting = rulePeople.filter((p) => p.active !== false && p.status === 'waitlist')
      const held = waiting.filter((p) => (p.offerExpiresAt ?? 0) > now).length
      places = {
        capacity: newcomer.capacity,
        going: newcomer.going,
        free: Math.max(0, newcomer.capacity - newcomer.going - held),
        held_by_waitlist_offers: held,
        on_waitlist: waiting.length,
        someone_new_can_join: newcomer.mayConfirm,
        organiser_can_offer_a_place: waiting.length > held && placeIsFreeToOffer({ capacity: newcomer.capacity, people: rulePeople, now }),
      }
    }
    // Where the person asking stands (propose_rsvp); "if_you_say_im_in" is the shared capacity rule.
    let yours: Record<string, unknown> | null = null
    const me = tracking ? data.participants.find((p) => p.user_id === ctx.userId) : undefined
    if (me) {
      const held = joinBlockedByWaitlist(me.confirmation_status, tripPlaces(data.trip, data.participants))
      const may = decideConfirm({ capacity: data.trip.capacity_limit, trackingOn: true, people: rulePeople, actorId: ctx.userId, now }).mayConfirm
      yours = {
        reply: reply.words(ctx.userId),
        ...(me.confirmation_status === 'confirmed' ? {} : { if_you_say_im_in: held ? 'not offered: a free place goes to the waitlist first' : may ? 'you get a place' : 'the trip is full: you go on the waitlist' }),
        ...(data.trip.confirmation_deadline ? { reply_by: dateWords(confirmationDeadlineDate(data.trip.confirmation_deadline, tripZone(data.trip))) } : {}),
      }
    }
    const events = data.timeline as unknown as Array<TimelineEvent & { event_date?: string; start_time?: string | null }>
    const fullRows: Array<{ row: Record<string, unknown>; arrival: boolean; departure: boolean }> = data.participants.map((p) => {
      const mine = getMyTravelEvents(events, p.user_id)
      const row: Record<string, unknown> = { person: nameOf(ctx, p.user_id) }
      if (p.role === 'organizer') row.role = 'Organiser'
      if (tracking) {
        row.reply = reply.words(p.user_id)
        const waitingOn: string[] = Array.isArray(p.conditional_user_ids) ? p.conditional_user_ids : []
        if (p.confirmation_status === 'conditional' && waitingOn.length > 0) row.depends_on = waitingOn.map((id) => nameOf(ctx, id))
        if (p.confirmation_status === 'conditional' && p.conditional_date) row.will_decide_by = dateWords(p.conditional_date)
      }
      const arrivalEnd = mine.arrival ? travelLegSummary(mine.arrival as never) : null
      const departureEnd = mine.departure ? travelLegSummary(mine.departure as never) : null
      const extra = getMyExtraTravelLegs(events, p.user_id)
      const journeys = [...extra.before, ...extra.after].map((e) => wrap(journeyLine(e as never)))
      row.travel_details = {
        arrival: mine.arrival ? wrap(travelLine(mine.arrival as never)) : 'not added yet',
        departure: mine.departure ? wrap(travelLine(mine.departure as never)) : 'not added yet',
        ...(arrivalEnd || departureEnd
          ? { other_end: { ...(arrivalEnd ? { arrival: wrap(arrivalEnd) } : {}), ...(departureEnd ? { departure: wrap(departureEnd) } : {}) } }
          : {}),
        ...(journeys.length > 0 ? { other_journeys: journeys } : {}),
      }
      return { row, arrival: Boolean(mine.arrival), departure: Boolean(mine.departure) }
    })
    // Big trip: keep each person's reply (the point of the tool) and only say whether travel was added, instead of cutting people off.
    const compact = JSON.stringify(fullRows.map((r) => r.row)).length > TOOL_RESULT_BUDGET_CHARS * 0.6
    const people = compact
      ? fullRows.map(({ row, arrival, departure }) => {
          const { travel_details: _t, ...rest } = row
          return { ...rest, arrival: arrival ? 'added' : 'not added yet', departure: departure ? 'added' : 'not added yet' }
        })
      : fullRows.map((r) => r.row)
    const counts: Record<string, number> = {}
    if (tracking) for (const p of data.participants) counts[reply.words(p.user_id)] = (counts[reply.words(p.user_id)] ?? 0) + 1
    return {
      content: boundedResult(
        {
          reply_tracking: tracking ? 'on' : 'off: replies to "Are you coming?" are not being tracked for this trip',
          count: people.length,
          ...(tracking ? { replies: counts } : {}),
          ...(places ? { places } : {}),
          ...(yours ? { your_reply: yours } : {}),
          ...(compact ? { detail_omitted: 'With this many people only whether arrival and departure were added is shown, not the times.' } : {}),
        },
        [{ key: 'people', rows: people, offset: offsetOf((args as { offset?: number | null }).offset), noun: 'people', offsetArg: 'offset' }]
      ),
    }
  },
})
