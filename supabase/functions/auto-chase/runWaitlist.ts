// The waitlist: offering a freed place to the next person in line, and emailing every live offer once.
//
// WHAT CHANGED (NOTIFY-01, NOTIFY-02, PPL-3, PPL-6):
//  - the queue is ordered by when the person JOINED the waitlist (trip_participants.waitlisted_at; created_at until that column exists);
//  - an offer that ran out is CLEARED, and that person counts as "offered": the next person is offered the place (before, the first in line was
//    re-offered every 48 hours for ever and nobody behind them was reached);
//  - the queue only cycles back to someone already offered when everyone has been offered, and nobody is offered more than 3 times in one stint;
//  - everybody gets their turn, whether or not they can be emailed (the app shows the offer); only a deleted account is passed over. ANY live offer
//    without a sent email gets one on the next hourly run (kind waitlist_offer, key offer:<trip>:<user>:<expiry epoch seconds>, so a new offer to
//    the same person is a new email). Where none can go, a "skipped" row says why; it counts as their turn, so an offer that runs out moves on;
//  - this is a transactional email (it answers a place that is theirs for 48 hours): not held for 08:00, not in the daily cap, not switched off by the
//    trip's reminder switches. Only the person's "money and place" switch stops it (users.personal_emails_enabled).
//
// INTERFACE WITH THE WAITLIST RULES (the people migration, W4-A): the engine reads trip_participants.(confirmation_status = 'waitlist',
// waitlist_offer_expires_at, waitlisted_at | created_at, active) and trips.(capacity_limit, confirmation_enabled). It writes only
// waitlist_offer_expires_at (compare-and-set), and writes notifications rows. Nothing else is needed from the database.
import { loadHeldBack } from '../_shared/heldBack.ts'
import { renderWaitlistOfferEmail } from '../_shared/emailTemplate.ts'
import { fetchAllIn } from '../_shared/fetchAll.ts'
import { tripPlaces } from '../_shared/todos/deps/rsvpStanding.ts'
import { hasTwoSwitches, personalEmailLinks, wantsPersonal } from '../_shared/paymentNoticeSwitches.ts'
import { momentText } from './chaseCopy.ts'
import { DEEP_LINKS, emailLink } from './chaseEngine.ts'
import { chaseScopes } from './chaseScope.ts'
import { decideEmailSuppression } from './emailSuppression.ts'
import { localDate, localTimeText, recipientZone } from './localTime.ts'
import { firstNameOf, loadUsers, readInWithFallback, type UserRow } from './loaders.ts'
import { MAX_OFFERS_PER_STINT, OFFER_KIND, offerKey } from './schedule.ts'
import { claimNotification, contentKey, finishNotification, isSentRow, sendSafely, defaultSleep } from './send.ts'
import type { Counts, Db, EmailSender, ParticipantRow, PlannedEmail, RunOptions, TripCtx } from './types.ts'
import { isDry } from './types.ts'

export const OFFER_HOURS = 48

export interface QueueEntry {
  user_id: string
  created_at: string | null
  waitlisted_at?: string | null
  waitlist_offer_expires_at: string | null
}

/** When the person joined the waitlist: waitlisted_at, else created_at (before that column exists). */
export function queuedAt(w: QueueEntry): string {
  return w.waitlisted_at ?? w.created_at ?? ''
}

export const hasLiveOffer = (w: QueueEntry, now: Date): boolean => !!w.waitlist_offer_expires_at && Date.parse(w.waitlist_offer_expires_at) > now.getTime()
export const hasExpiredOffer = (w: QueueEntry, now: Date): boolean => !!w.waitlist_offer_expires_at && Date.parse(w.waitlist_offer_expires_at) <= now.getTime()

const ms = (iso: string | null | undefined): number => (iso ? Date.parse(iso) || 0 : 0)

export function sortQueue<T extends QueueEntry>(queue: readonly T[]): T[] {
  return [...queue].sort((a, b) => ms(queuedAt(a)) - ms(queuedAt(b)) || a.user_id.localeCompare(b.user_id))
}

export interface OfferHistory { count: number; lastAt: string | null }

/**
 * Who gets the next free place. `canNotify` says whether the person can be emailed. Order: people who have not been offered in this stint, by queue
 * position; when everyone has had a turn, the queue cycles to whoever was offered longest ago. Nobody is offered more than MAX_OFFERS_PER_STINT times.
 */
export function pickNextForOffer(queue: readonly QueueEntry[], now: Date, history: ReadonlyMap<string, OfferHistory>, canNotify: (userId: string) => boolean): QueueEntry | null {
  const eligible = sortQueue(queue).filter((w) => !hasLiveOffer(w, now) && canNotify(w.user_id) && (history.get(w.user_id)?.count ?? 0) < MAX_OFFERS_PER_STINT)
  const fresh = eligible.filter((w) => (history.get(w.user_id)?.count ?? 0) === 0)
  if (fresh.length > 0) return fresh[0]
  return [...eligible].sort((a, b) => ms(history.get(a.user_id)?.lastAt) - ms(history.get(b.user_id)?.lastAt))[0] ?? null
}

interface OfferRow { user_id: string; entity_id: string | null; dedupe_key: string; sent_at: string | null; status?: string | null; channel?: string | null }

export interface WaitlistOutcome { counts: Counts; planned: PlannedEmail[]; offers: Array<{ trip_id: string; user_id: string; expires_at: string }> }

export async function runWaitlist(
  db: Db, sender: EmailSender, now: Date, opts: RunOptions,
  ctx: { trips: TripCtx[]; participants: Map<string, ParticipantRow[]> },
): Promise<WaitlistOutcome> {
  const counts: Counts = { trips_with_waitlist: 0, offers_cleared: 0, offers_made: 0, offer_emails_sent: 0, offer_emails_failed: 0, offer_emails_would_send: 0, offer_emails_skipped_opt_out: 0 }
  const planned: PlannedEmail[] = []
  const offers: WaitlistOutcome['offers'] = []
  const dry = isDry(opts)
  const sleep = opts.sleep ?? defaultSleep

  const tripsWithList = ctx.trips.filter((t) => t.confirmation_enabled === true && chaseScopes(t, now).planning && ctx.participants.get(t.id)?.some((p) => p.confirmation_status === 'waitlist'))
  counts.trips_with_waitlist = tripsWithList.length
  if (tripsWithList.length === 0) return { counts, planned, offers }
  const tripIds = tripsWithList.map((t) => t.id)

  // Offers that ran out are lapsed by the database's own rule first (20261222140000), which also records WHEN, so People shows it and the organiser's
  // "who is next" puts that person behind those who have not had a turn. Without the function (or in a test client) the loop below clears them as before.
  if (!dry && typeof (db as { rpc?: unknown }).rpc === 'function') {
    for (const tripId of tripIds) {
      const { data, error } = await db.rpc('lapse_expired_waitlist_offers', { p_trip_id: tripId, p_now: now.toISOString() })
      if (!error && typeof data === 'number') counts.offers_cleared += data
      else if (error && error.code !== 'PGRST202' && error.code !== '42883') console.warn('[auto-chase] could not lapse expired offers:', error.code ?? '')
    }
  }

  const queueCols = 'trip_id, user_id, created_at, waitlist_offer_expires_at'
  const queueRows = await readInWithFallback<QueueEntry & { trip_id: string }>(
    db, 'trip_participants', `${queueCols}, waitlisted_at`, queueCols, 'trip_id', tripIds,
    (q) => q.eq('active', true).eq('confirmation_status', 'waitlist'), 'trip_id')
  const offerRows = await fetchAllIn<OfferRow>(tripIds, (ids, from, to) =>
    db.from('notifications').select('user_id, entity_id, dedupe_key, sent_at, status, channel').eq('kind', OFFER_KIND).in('entity_id', ids).order('id').range(from, to))

  const users = await loadUsers(db, [...new Set(queueRows.map((r) => r.user_id))])
  // Who may be OFFERED a place: everybody who can still sign in and see it. Whether they are emailed is decided below.
  const canBeOffered = (uid: string) => {
    const u = users.get(uid)
    return !!u && !u.deleted_at
  }

  // their turn is kept (the offer is in the app); only the email is held back
  const held = await loadHeldBack(db, tripIds)

  for (const trip of tripsWithList) {
    try {
      const queue = sortQueue(queueRows.filter((r) => r.trip_id === trip.id))
      const going = tripPlaces({ capacity_limit: trip.capacity_limit ?? null, confirmation_enabled: trip.confirmation_enabled ?? null, confirmation_deadline: trip.confirmation_deadline ?? null }, ctx.participants.get(trip.id) ?? []).going
      const capacity = typeof trip.capacity_limit === 'number' && trip.capacity_limit > 0 ? trip.capacity_limit : null

      // An offer that ran out is cleared (compare-and-set on the expiry we read), so the place is free again for the next person.
      for (const w of queue.filter((x) => hasExpiredOffer(x, now))) {
        counts.offers_cleared++
        if (dry) { w.waitlist_offer_expires_at = null; continue }
        const { data, error } = await db.from('trip_participants').update({ waitlist_offer_expires_at: null })
          .eq('trip_id', trip.id).eq('user_id', w.user_id).eq('confirmation_status', 'waitlist').eq('waitlist_offer_expires_at', w.waitlist_offer_expires_at).select('user_id')
        if (!error && (data as unknown[] | null)?.length) w.waitlist_offer_expires_at = null
        else console.warn('[auto-chase] could not clear an expired offer')
      }

      // History of offers in this stint (a row for any offer made since the person joined the waitlist, whatever happened to its email).
      const history = new Map<string, OfferHistory>()
      for (const w of queue) {
        const since = ms(queuedAt(w))
        const mine = offerRows.filter((r) => r.user_id === w.user_id && r.entity_id === trip.id && ms(r.sent_at) >= since)
        history.set(w.user_id, { count: mine.length, lastAt: mine.map((r) => r.sent_at as string).sort((a, b) => ms(a) - ms(b)).pop() ?? null })
      }

      // Write new offers for the free places nobody holds.
      if (capacity !== null) {
        let spots = capacity - going - queue.filter((w) => hasLiveOffer(w, now)).length
        while (spots > 0) {
          const next = pickNextForOffer(queue, now, history, canBeOffered)
          if (!next) break
          const expiresAt = new Date(now.getTime() + OFFER_HOURS * 3600_000).toISOString()
          if (!dry) {
            const { data, error } = await db.from('trip_participants').update({ waitlist_offer_expires_at: expiresAt })
              .eq('trip_id', trip.id).eq('user_id', next.user_id).eq('confirmation_status', 'waitlist').eq('active', true).is('waitlist_offer_expires_at', null).select('user_id')
            if (error || !(data as unknown[] | null)?.length) { history.set(next.user_id, { count: MAX_OFFERS_PER_STINT, lastAt: null }); continue }
          }
          next.waitlist_offer_expires_at = expiresAt
          history.set(next.user_id, { count: (history.get(next.user_id)?.count ?? 0) + 1, lastAt: now.toISOString() })
          counts.offers_made++
          offers.push({ trip_id: trip.id, user_id: next.user_id, expires_at: expiresAt })
          spots--
        }
      }

      // Email every live offer that has not been emailed yet (this run's, and any an organiser made by hand).
      for (const w of queue.filter((x) => hasLiveOffer(x, now))) {
        const expiresAt = w.waitlist_offer_expires_at as string
        const key = offerKey(trip.id, w.user_id, expiresAt)
        if (offerRows.some((r) => r.dedupe_key === key && (isSentRow(r) || r.status === 'skipped'))) continue
        const user = users.get(w.user_id)
        if (user?.deleted_at) continue // nothing to send and nobody to tell
        if (held(trip.id, w.user_id)) {
          if (!dry) {
            const c = await claimNotification(db, { trip_id: trip.id, user_id: w.user_id, kind: OFFER_KIND, entity_type: 'trip_participant', entity_id: trip.id, dedupe_key: key, title: `A place on ${trip.name}` }, now)
            if (c.claimed) await finishNotification(db, c.id, { status: 'skipped', detail: 'not_joined', now })
          }
          continue
        }
        const suppression = decideEmailSuppression({ emailChannelAvailable: sender.available, hasEmailAddress: !!user?.email, emailNotificationsEnabled: wantsPersonal(user) })
        if (!suppression.canSend) {
          const off = suppression.skipReason === 'opt_out'
          if (off) counts.offer_emails_skipped_opt_out++
          if (!dry) {
            const c = await claimNotification(db, { trip_id: trip.id, user_id: w.user_id, kind: OFFER_KIND, entity_type: 'trip_participant', entity_id: trip.id, dedupe_key: key, title: `A place on ${trip.name}` }, now)
            // No provider is our fault and may be put right within the offer: 'failed' is tried again. The other two are the person's own.
            const detail = off ? (hasTwoSwitches(user) ? 'personal_off' : 'opted_out') : suppression.skipReason === 'no_email' ? 'no_email' : 'no_provider'
            if (c.claimed) await finishNotification(db, c.id, { status: detail === 'no_provider' ? 'failed' : 'skipped', detail, now })
          }
          continue
        }
        const zone = recipientZone(user, [trip.zone])
        const rendered = renderWaitlistOfferEmail(await offerInput(user, trip, expiresAt, zone, now, opts))
        if (dry) {
          counts.offer_emails_would_send++
          planned.push({ user_id: w.user_id, kind: 'waitlist_offer', trip_ids: [trip.id], kinds: [OFFER_KIND], items: 1, subject: rendered.subject, local_date: localDate(now, zone), local_time: localTimeText(now, zone), zone })
          continue
        }
        const claim = await claimNotification(db, { trip_id: trip.id, user_id: w.user_id, kind: OFFER_KIND, entity_type: 'trip_participant', entity_id: trip.id, dedupe_key: key, title: `A place on ${trip.name}` }, now)
        if (!claim.claimed) continue
        const { unsubscribeUrl } = await personalEmailLinks(user, opts.appBaseUrl, { secret: opts.unsubscribeSecret, functionsBaseUrl: opts.functionsBaseUrl })
        const message = { toEmail: user!.email as string, toName: user?.full_name ?? undefined, subject: rendered.subject, text: rendered.text, html: rendered.html, unsubscribeUrl }
        const sent = await sendSafely(sender, { ...message, idempotencyKey: await contentKey(key, message) })
        await finishNotification(db, claim.id, { status: sent.ok ? 'sent' : 'failed', detail: sent.ok ? null : sent.detail, now: new Date() })
        if (sent.ok) counts.offer_emails_sent++
        else counts.offer_emails_failed++
        if (opts.paceMs > 0) await sleep(opts.paceMs)
      }
    } catch (e) {
      console.warn('[auto-chase] waitlist failed for a trip, continuing:', e instanceof Error ? e.message.slice(0, 120) : 'error')
    }
  }
  return { counts, planned, offers }
}

async function offerInput(user: UserRow | undefined, trip: TripCtx, expiresAt: string, zone: string, now: Date, opts: RunOptions) {
  return {
    greetingName: firstNameOf(user) ?? 'there',
    tripName: trip.name,
    expiresLabel: momentText(expiresAt, zone, now),
    openUrl: emailLink(opts.appBaseUrl, trip.id, DEEP_LINKS.rsvp()),
    footer: (await personalEmailLinks(user, opts.appBaseUrl, { secret: opts.unsubscribeSecret, functionsBaseUrl: opts.functionsBaseUrl })).footer,
  }
}
