// The reminder run: collect every open loop of every trip whose switches are on, then hand them to the daily email (digest.ts).
//
// A trip's switches (chase_settings, see _shared/chaseSettings.ts and schedule.ts): `enabled` -> the bundled reminders, `action_reminders` -> the
// to-do ladder, `paused` -> all of it off. Messages to the group
// (collectUpdates.ts) need only `paused` to be off. One trip failing (a failed read, a bad row) skips THAT TRIP for this run and nothing else: its items are
// dropped as a whole, so a half-read trip can never chase people for something they already did.
import { loadHeldBack } from '../_shared/heldBack.ts'
import { actionRemindersOn, summaryRemindersOn } from '../_shared/chaseSettings.ts'
import { collectActions } from './collectActions.ts'
import { collectCheckin, collectConditionalDates, collectMissingTravel, collectNoTransport, collectQuestions, collectRsvp, collectUnclaimed, type CollectCtx } from './collectChase.ts'
import { collectDecisions } from './collectDecisions.ts'
import { loadUpdates, updateItems } from './collectUpdates.ts'
import { type DigestOutcome, runDigests } from './digest.ts'
import { loadUsers } from './loaders.ts'
import { recipientZone } from './localTime.ts'
import { collectSettlements } from './runSettlements.ts'
import type { ChaseItem, Db, EmailSender, ParticipantRow, RunOptions, TripCtx } from './types.ts'

export interface ReminderOutcome extends DigestOutcome {
  scanned_trips: number
  failed_trips: number
}

export async function runReminders(
  db: Db, sender: EmailSender, now: Date, opts: RunOptions,
  ctx: { trips: TripCtx[]; participants: Map<string, ParticipantRow[]> },
): Promise<ReminderOutcome> {
  const items: ChaseItem[] = []
  const tripsById = new Map(ctx.trips.map((t) => [t.id, t]))
  const muted = new Map<string, Set<string>>()
  let scanned = 0
  let failed = 0

  const live = ctx.trips.filter((t) => summaryRemindersOn(t.settings) || actionRemindersOn(t.settings))
  // A message to the group goes with the reminders off too (not when the trip's emails are paused).
  const updates = await loadUpdates(db, now, ctx.trips)
  const told = ctx.trips.filter((t) => updates.some((u) => u.trip_id === t.id))
  const peopleIds = [...new Set([...[...live, ...told].flatMap((t) => (ctx.participants.get(t.id) ?? []).map((p) => p.user_id)), ...updates.map((u) => u.author)])]
  const users = await loadUsers(db, peopleIds)

  for (const trip of told) {
    const participants = ctx.participants.get(trip.id) ?? []
    muted.set(trip.id, new Set(participants.filter((p) => p.reminders_muted === true).map((p) => p.user_id)))
    items.push(...updateItems(updates, opts.appBaseUrl, trip, participants, users))
  }

  for (const trip of live) {
    const participants = ctx.participants.get(trip.id) ?? []
    muted.set(trip.id, new Set(participants.filter((p) => p.reminders_muted === true).map((p) => p.user_id)))
    scanned++
    try {
      const c: CollectCtx = { db, now, appBaseUrl: opts.appBaseUrl, trip, participants }
      const recipientZoneFor = (uid: string) => recipientZone(users.get(uid), [trip.zone])
      const found: ChaseItem[] = []
      if (summaryRemindersOn(trip.settings)) {
        found.push(
          ...(await collectUnclaimed(c)),
          ...(await collectQuestions({ ...c, recipientZoneFor })),
          ...collectRsvp(c),
          ...collectConditionalDates(c),
          ...(await collectSettlements(c)),
          ...(await collectNoTransport(c)),
          ...(await collectMissingTravel(c)),
          ...(await collectCheckin(c)),
          ...(await collectDecisions(c)),
        )
      }
      if (actionRemindersOn(trip.settings)) found.push(...(await collectActions(c)))
      items.push(...found)
    } catch (e) {
      failed++
      console.warn('[auto-chase] trip skipped this run (a lookup failed):', e instanceof Error ? e.message.slice(0, 120) : 'error')
    }
  }

  // somebody only added to a trip by somebody else gets nothing arising from it (reminders and group messages alike)
  const held = await loadHeldBack(db, items.map((i) => i.tripId))
  const out = await runDigests(db, sender, now, opts, { items: items.filter((i) => !held(i.tripId, i.userId)), trips: tripsById, muted, users })
  return { ...out, scanned_trips: scanned, failed_trips: failed }
}
