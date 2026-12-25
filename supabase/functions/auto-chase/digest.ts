// The daily email: one per person per local day, about 08:00 on THEIR clock, claimed before it is sent.
//
// The items arrive already collected (collectChase / collectActions / runSettlements / collectDecisions). Here:
//   1. caps      per item: at most the trip's max_reminders EMAILS that really went out, then the item is escalated to the Waiting-on board
//   2. mutes     a person who muted a trip gets nothing from it
//   3. who is due   the run is hourly; a person's email is due in the first run at or after digest_hour (08:00) on their clock, before 20:00
//   4. quiet hours  a trip's quiet hours are read on the RECIPIENT's clock: that trip's items wait for a later hourly run
//   5. opt-out      reminders off (users.email_notifications_enabled) or a deleted account: nothing is sent, one "skipped" line explains it in the organiser's log
//   6. claim        the person's day lock `digest:<user>:<local date>` and every item row are claimed (pending) before anything is sent
//   7. send, then   sent / failed on every row. A failed row never counts (not toward a cap, not as the day's email) and is tried again next hour
// A dry run does steps 1-5 and records what WOULD be sent; it claims and sends nothing. digest_preview (the release
// window) sends only the "We have an answer" items and records the rest.
import { unsubscribePageUrl, unsubscribeUrlFor } from '../_shared/unsubscribeToken.ts'
import { renderDigestEmail, type DigestTripSection } from '../_shared/emailTemplate.ts'
import { digestLead } from '../_shared/emailTemplateSubject.ts'
import { fetchAllIn } from '../_shared/fetchAll.ts'
import { hourInQuietHours } from '../_shared/chaseSettings.ts'
import { DEEP_LINKS, emailLink } from './chaseEngine.ts'
import { decideEmailSuppression } from './emailSuppression.ts'
import { emailsProfileUrl, wantsReminders } from '../_shared/paymentNoticeSwitches.ts'
import { digestWindowOpen, localDate, localHour, localTimeText, recipientZone, zoneTimeLabel } from './localTime.ts'
import { type UserRow, firstNameOf, loadUsers } from './loaders.ts'
import { digestLockKey, DIGEST_LOCK_KIND, itemDedupeKey } from './schedule.ts'
import { claimNotification, contentKey, finishNotification, isPermanentFailure, isSentRow, PENDING_STALE_MS, sendSafely, defaultSleep } from './send.ts'
import type { ChaseItem, Counts, Db, EmailSender, PlannedEmail, RunOptions, SendableItem, TripCtx } from './types.ts'
import { isDry } from './types.ts'

export interface Escalation { trip_id: string; user_id: string; kind: string; entity_id: string; description: string }

interface SentRow { user_id: string; kind: string; entity_id: string | null; dedupe_key: string; status?: string | null; channel?: string | null }

/** Step 1: per-item caps from what has really been SENT. Paged and filtered to the items at hand, so it is exact at any history size (NOTIFY-07). */
export async function applyCaps(db: Db, items: ChaseItem[]): Promise<{ sendable: SendableItem[]; escalations: Escalation[] }> {
  const sendable: SendableItem[] = []
  const escalations: Escalation[] = []
  if (items.length === 0) return { sendable, escalations }
  const counted = items.filter((i) => !i.dedupeKey)
  const keyed = items.filter((i) => i.dedupeKey)

  const sentCount = new Map<string, number>()
  if (counted.length > 0) {
    const kinds = [...new Set(counted.map((i) => i.kind))]
    const rows = await fetchAllIn<SentRow>([...new Set(counted.map((i) => i.entityId))], (ids, from, to) =>
      db.from('notifications').select('user_id, kind, entity_id, dedupe_key, status, channel').in('entity_id', ids).in('kind', kinds).order('id').range(from, to))
    for (const r of rows) {
      if (!isSentRow(r)) continue
      const k = `${r.user_id}:${r.kind}:${r.entity_id}`
      sentCount.set(k, (sentCount.get(k) ?? 0) + 1)
    }
  }
  const keySent = new Set<string>()
  if (keyed.length > 0) {
    const rows = await fetchAllIn<SentRow>(keyed.map((i) => i.dedupeKey as string), (ids, from, to) =>
      db.from('notifications').select('user_id, kind, entity_id, dedupe_key, status, channel').in('dedupe_key', ids).order('dedupe_key').range(from, to))
    for (const r of rows) if (isSentRow(r)) keySent.add(r.dedupe_key)
  }

  for (const item of items) {
    if (item.dedupeKey) {
      // Announced once, ever: outside the reminder cap, never escalated.
      if (!keySent.has(item.dedupeKey)) sendable.push({ ...item, seq: 1 })
      continue
    }
    const prior = sentCount.get(`${item.userId}:${item.kind}:${item.entityId}`) ?? 0
    if (prior >= item.maxReminders) {
      escalations.push({ trip_id: item.tripId, user_id: item.userId, kind: item.kind, entity_id: item.entityId, description: `${item.description} -- reminder cap reached, needs a personal nudge` })
      continue
    }
    sendable.push({ ...item, seq: prior + 1 })
  }
  return { sendable, escalations }
}

export interface DigestInput {
  items: ChaseItem[]
  trips: Map<string, TripCtx>
  /** tripId -> user ids who muted that trip */
  muted: Map<string, Set<string>>
  /** People already loaded by the caller (saves a read). */
  users?: Map<string, UserRow>
}

export interface DigestOutcome {
  counts: Counts
  planned: PlannedEmail[]
  escalations: Escalation[]
}

const section = (i: ChaseItem, appBaseUrl: string): DigestTripSection => ({
  tripName: i.tripName,
  tripLink: emailLink(appBaseUrl, i.tripId),
  actionRows: [],
  otherLines: [],
  todosLink: emailLink(appBaseUrl, i.tripId, DEEP_LINKS.todos()),
})

/** Compose one person's email from their items (pure apart from the unsubscribe links, which are signed). */
export async function composeDigest(
  user: UserRow | undefined,
  userId: string,
  zone: string,
  items: SendableItem[],
  opts: RunOptions,
  today: string,
): Promise<ReturnType<typeof renderDigestEmail>> {
  const sectionsByTrip = new Map<string, DigestTripSection>()
  const noted = new Set<string>()
  for (const i of items) {
    let s = sectionsByTrip.get(i.tripId)
    if (!s) {
      s = section(i, opts.appBaseUrl)
      s.muteUrl = unsubscribePageUrl(await unsubscribeUrlFor({ userId, tripId: i.tripId, secret: opts.unsubscribeSecret, functionsBaseUrl: opts.functionsBaseUrl }), opts.appBaseUrl)
      sectionsByTrip.set(i.tripId, s)
    }
    if (i.kind === 'group_update') (s.updates ??= []).push({ text: i.description, link: i.deepLink })
    else if (i.decision) (s.decisions ??= []).push({ headline: i.decision.headline, details: i.decision.details, link: i.deepLink })
    else if (i.actionReminder) {
      s.actionRows.push({ title: i.actionReminder.title, deadlineLabel: i.actionReminder.deadlineLabel, chipLabel: i.actionReminder.chipLabel, chipTone: i.actionReminder.chipTone, link: i.deepLink })
    } else {
      // once per trip, however many listed payments there are
      const footnote = i.footnote && !noted.has(`${i.tripId} ${i.footnote}`) ? i.footnote : null
      if (footnote) noted.add(`${i.tripId} ${footnote}`)
      s.otherLines.push({ description: footnote ? `${i.description}. ${footnote}` : i.description, link: i.deepLink })
    }
  }
  const sections = [...sectionsByTrip.values()]
  const lead = digestLead(items.map((i) => ({ kind: i.kind, tripId: i.tripId, tripName: i.tripName, link: i.deepLink, day: i.day })), today)
  const unsubscribeUrl = unsubscribePageUrl(await unsubscribeUrlFor({ userId, secret: opts.unsubscribeSecret, functionsBaseUrl: opts.functionsBaseUrl }), opts.appBaseUrl)
  return renderDigestEmail({
    subject: lead.subject,
    cta: lead.button,
    greetingName: firstNameOf(user) ?? 'there',
    sections,
    zoneNote: items.some((i) => i.hasTime) ? `Times are shown in ${zoneTimeLabel(zone)}.` : undefined,
    footer: { unsubscribeUrl, profileUrl: emailsProfileUrl(opts.appBaseUrl) },
  })
}

export async function runDigests(db: Db, sender: EmailSender, now: Date, opts: RunOptions, input: DigestInput): Promise<DigestOutcome> {
  const counts: Counts = {
    items_found: input.items.length, items_over_cap: 0, items_muted: 0, items_held_quiet_hours: 0, users_with_items: 0, users_not_due: 0,
    users_already_done: 0, users_opted_out: 0, users_no_address: 0, users_no_provider: 0, users_nothing_new: 0, emails_sent: 0, emails_failed: 0, emails_would_send: 0,
  }
  const planned: PlannedEmail[] = []
  const dry = isDry(opts)
  const preview = opts.mode === 'digest_preview'
  const sleep = opts.sleep ?? defaultSleep

  const { sendable, escalations } = await applyCaps(db, input.items)
  counts.items_over_cap = escalations.length

  // Step 2: mutes.
  const afterMute = sendable.filter((i) => {
    if (input.muted.get(i.tripId)?.has(i.userId)) { counts.items_muted++; return false }
    return true
  })
  const byUser = new Map<string, SendableItem[]>()
  for (const i of afterMute) byUser.set(i.userId, [...(byUser.get(i.userId) ?? []), i])
  counts.users_with_items = byUser.size
  if (byUser.size === 0) return { counts, planned, escalations }

  const userIds = [...byUser.keys()].sort()
  const users = input.users && userIds.every((u) => input.users!.has(u)) ? input.users : await loadUsers(db, userIds)

  // The day locks and anything this person was emailed in the last 20 hours, in one paged read.
  const zones = new Map<string, string>()
  for (const uid of userIds) {
    const tripZones = (byUser.get(uid) ?? []).map((i) => input.trips.get(i.tripId)?.zone ?? '')
    zones.set(uid, recipientZone(users.get(uid), tripZones))
  }
  const recentSince = new Date(now.getTime() - 20 * 3600_000).toISOString()
  const lockRows = await fetchAllIn<{ user_id: string; dedupe_key: string; status: string | null; channel: string | null; sent_at: string | null; detail: string | null }>(userIds, (ids, from, to) =>
    db.from('notifications').select('user_id, dedupe_key, status, channel, sent_at, detail').eq('kind', DIGEST_LOCK_KIND).in('user_id', ids).gte('sent_at', recentSince).order('id').range(from, to))
  const locksByUser = new Map<string, typeof lockRows>()
  for (const r of lockRows) locksByUser.set(r.user_id, [...(locksByUser.get(r.user_id) ?? []), r])

  for (const uid of userIds) {
    const user = users.get(uid)
    const zone = zones.get(uid) as string
    // Step 3: due now?
    if (!digestWindowOpen(now, zone, opts.digestHour)) { counts.users_not_due++; continue }
    const date = localDate(now, zone)
    const lockKey = digestLockKey(uid, date)
    const mine = locksByUser.get(uid) ?? []
    const today = mine.find((r) => r.dedupe_key === lockKey)
    const emailedRecently = mine.some((r) => isSentRow(r) && r.dedupe_key !== lockKey)
    const inFlight = today?.status === 'pending' && now.getTime() - (Date.parse(today.sent_at ?? '') || 0) < PENDING_STALE_MS
    if (emailedRecently || (today && (isSentRow(today) || today.status === 'skipped' || isPermanentFailure(today) || inFlight))) { counts.users_already_done++; continue }

    // Step 4: quiet hours, on the recipient's own clock, trip by trip.
    const hour = localHour(now, zone)
    let items = (byUser.get(uid) ?? []).filter((i) => {
      if (hourInQuietHours(i.settings, hour)) { counts.items_held_quiet_hours++; return false }
      return true
    })
    if (items.length === 0) continue

    // Step 5: may we email this person at all?
    const suppression = decideEmailSuppression({ emailChannelAvailable: sender.available, hasEmailAddress: !!user?.email, emailNotificationsEnabled: wantsReminders(user) })
    if (!suppression.canSend) {
      if (suppression.skipReason === 'opt_out') {
        counts.users_opted_out++
        if (!dry && !preview) await recordSkippedDay(db, now, uid, lockKey, items[0], 'opted_out')
      } else if (suppression.skipReason === 'no_email') counts.users_no_address++
      else counts.users_no_provider++
      continue
    }

    // Only planned: everything in a dry run; in digest_preview everything but "We have an answer", which is sent because
    // the question is only announced for a day or so and would otherwise never be.
    const held = dry ? items : preview ? items.filter((i) => !i.decision) : []
    if (held.length > 0) {
      const rendered = await composeDigest(user, uid, zone, held, opts, date)
      counts.emails_would_send++
      planned.push({ user_id: uid, kind: 'digest', trip_ids: [...new Set(held.map((i) => i.tripId))], kinds: [...new Set(held.map((i) => i.kind))], items: rendered.itemCount, subject: rendered.subject, local_date: date, local_time: localTimeText(now, zone), zone })
    }
    if (dry) continue
    if (preview) {
      items = items.filter((i) => !!i.decision)
      if (items.length === 0) continue
    }

    // Step 6: claim the day, then every item.
    const lock = await claimNotification(db, {
      trip_id: items[0].tripId, user_id: uid, kind: DIGEST_LOCK_KIND, entity_type: 'user', entity_id: uid, dedupe_key: lockKey,
      title: [...new Set(items.map((i) => i.tripName))].join(', ').slice(0, 200),
    }, now)
    if (!lock.claimed) { counts.users_already_done++; continue }
    const claimedItems: Array<{ item: SendableItem; id: string }> = []
    for (const item of items) {
      const c = await claimNotification(db, {
        trip_id: item.tripId, user_id: uid, kind: item.kind, entity_type: item.entityType, entity_id: item.entityId, dedupe_key: itemDedupeKey(item, item.seq), title: (item.title ?? item.description).slice(0, 300),
      }, now, { reclaimSkipped: true })
      if (c.claimed) claimedItems.push({ item, id: c.id })
    }
    if (claimedItems.length === 0) {
      await finishNotification(db, lock.id, { status: 'skipped', detail: 'nothing_new', now })
      counts.users_nothing_new++
      continue
    }
    items = claimedItems.map((c) => c.item)

    // Step 7: send, then record what happened on every row.
    const rendered = await composeDigest(user, uid, zone, items, opts, date)
    const unsubscribeUrl = await unsubscribeUrlFor({ userId: uid, secret: opts.unsubscribeSecret, functionsBaseUrl: opts.functionsBaseUrl })
    const message = {
      toEmail: user!.email as string,
      toName: user?.full_name ?? undefined,
      subject: rendered.subject,
      text: rendered.text,
      html: rendered.html,
      unsubscribeUrl: unsubscribeUrl ?? undefined,
    }
    const sent = await sendSafely(sender, { ...message, idempotencyKey: await contentKey(`digest:${uid}:${date}`, message) })
    const finishedAt = new Date()
    const status = sent.ok ? 'sent' : 'failed'
    const detail = sent.ok ? null : sent.detail
    for (const c of claimedItems) await finishNotification(db, c.id, { status, detail, now: finishedAt })
    await finishNotification(db, lock.id, { status, detail, now: finishedAt })
    if (sent.ok) {
      counts.emails_sent++
      await markLadderStagesSent(db, uid, claimedItems.map((c) => c.item))
    } else counts.emails_failed++
    if (opts.paceMs > 0) await sleep(opts.paceMs)
  }
  return { counts, planned, escalations }
}

/** One line a day that says why this person got nothing (the organiser's log shows it as "They turned reminder emails off"). */
async function recordSkippedDay(db: Db, now: Date, userId: string, lockKey: string, item: ChaseItem, detail: string): Promise<void> {
  const c = await claimNotification(db, { trip_id: item.tripId, user_id: userId, kind: DIGEST_LOCK_KIND, entity_type: 'user', entity_id: userId, dedupe_key: lockKey, title: item.tripName }, now)
  if (c.claimed) await finishNotification(db, c.id, { status: 'skipped', detail, now })
}

/** The to-do ladder remembers each stage it has mailed, so the same stage is never sent twice (reset by the database when the date changes). */
async function markLadderStagesSent(db: Db, userId: string, items: SendableItem[]): Promise<void> {
  const rows = items.filter((i) => i.actionReminder).map((i) => ({ action_id: i.actionReminder!.actionId, trip_id: i.tripId, user_id: userId, stage: i.actionReminder!.stage }))
  if (rows.length === 0) return
  const { error } = await db.from('trip_action_reminders').upsert(rows, { onConflict: 'action_id,user_id,stage', ignoreDuplicates: true })
  if (error) console.warn('[auto-chase] could not record sent to-do stages:', error.code ?? '')
}
