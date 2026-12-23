// Test entrypoint: POST {"test_digest": {"trip_id", "user_id", "to_email"}} (same cron / service-role auth as the run). Composes ONE person's to-do
// email for ONE trip and sends it to the single address given, never to the person's own. It writes nothing (no notification rows, no to-do stage
// rows), so a test can never fan out or use up a real reminder. It carries the real List-Unsubscribe header, so the release check can look at the
// original message in Gmail. Every open dated to-do relevant to the person is included, regardless of reminder window.
import { renderDigestEmail, type DigestActionRow } from '../_shared/emailTemplate.ts'
import { digestLead } from '../_shared/emailTemplateSubject.ts'
import { emailsProfileUrl } from '../_shared/paymentNoticeSwitches.ts'
import { jsonResponse } from '../_shared/errors.ts'
import { unsubscribePageUrl, unsubscribeUrlFor } from '../_shared/unsubscribeToken.ts'
import { tripToday, tripZone } from '../_shared/time/tripToday.ts'
import { actionDueChipLabel, actionReminderStage, effectiveActionDueDate } from './actionDueDate.ts'
import { dueDateLabel, readClosedSectionIds, readSectionVoters, stageChipTone, waitsToBeSure } from './collectActions.ts'
import { DEEP_LINKS, emailLink } from './chaseEngine.ts'
import { readWithFallback, firstNameOf } from './loaders.ts'
import { outstandingTargets } from './outstandingTargets.ts'
import { sendSafely } from './send.ts'
import { zoneTimeLabel } from './localTime.ts'
import type { Db, EmailSender, RunOptions } from './types.ts'

export async function handleTestDigest(
  db: Db, sender: EmailSender, now: Date, opts: RunOptions,
  params: { trip_id?: string; user_id?: string; to_email?: string },
): Promise<Response> {
  const { trip_id, user_id, to_email } = params
  if (!trip_id || !user_id || !to_email) return jsonResponse({ success: false, error: 'test_digest requires trip_id, user_id and to_email' }, 400)

  const { data: trip } = await db.from('trips').select('id, name, start_date, time_zone, confirmation_enabled').eq('id', trip_id).maybeSingle()
  if (!trip) return jsonResponse({ success: false, error: 'trip not found' }, 404)
  const zone = tripZone(trip)
  const today = tripToday(trip, now)

  const { data: userRow } = await db.from('users').select('first_name, full_name').eq('id', user_id).maybeSingle()
  const { data: participants } = await db.from('trip_participants').select('user_id, confirmation_status').eq('trip_id', trip_id).eq('active', true)
  if (!(participants ?? []).some((p: { user_id: string }) => p.user_id === user_id)) {
    return jsonResponse({ success: false, error: 'user is not an active participant of the trip' }, 400)
  }

  const actions = await readWithFallback<{ id: string; title: string; assigned_to: string | null; deadline_kind: 'fixed' | 'before_trip'; due_date: string | null; section_id: string | null; who_mode?: string | null }>(
    db, 'trip_actions', 'id, title, assigned_to, deadline_kind, due_date, section_id, who_mode', 'id, title, assigned_to, deadline_kind, due_date, section_id', (q) => q.eq('trip_id', trip_id).is('completed_at', null).order('id'))
  const sectionIds = [...new Set(actions.map((a) => a.section_id).filter((id): id is string => !!id))]
  const sectionVoters = await readSectionVoters(db, sectionIds)
  const closed = await readClosedSectionIds(db, sectionIds)
  const { data: completions } = await db.from('trip_action_completions').select('action_id, user_id').eq('trip_id', trip_id)
  const doneBy = new Map<string, Set<string>>()
  for (const c of (completions ?? []) as Array<{ action_id: string; user_id: string }>) doneBy.set(c.action_id, (doneBy.get(c.action_id) ?? new Set()).add(c.user_id))

  const rows: Array<{ dueDate: string; row: DigestActionRow }> = []
  for (const a of actions) {
    if (a.who_mode === 'anyone' && !a.assigned_to) continue
    if (a.assigned_to && a.assigned_to !== user_id) continue
    if (!a.assigned_to && waitsToBeSure({ ...trip, today }, (participants as Array<{ user_id: string; confirmation_status?: string | null }>).find((p) => p.user_id === user_id)!)) continue
    if (outstandingTargets([user_id], a.section_id, doneBy.get(a.id) ?? new Set(), sectionVoters, closed).length === 0) continue
    const dueDate = effectiveActionDueDate({ deadline_kind: a.deadline_kind, due_date: a.due_date, tripStartDate: trip.start_date })
    if (!dueDate) continue
    rows.push({
      dueDate,
      row: {
        title: a.title,
        link: emailLink(opts.appBaseUrl, trip.id, DEEP_LINKS.todo(a.id)),
        deadlineLabel: dueDateLabel(dueDate, a.deadline_kind),
        chipLabel: actionDueChipLabel(dueDate, today),
        chipTone: stageChipTone(actionReminderStage(dueDate, today)),
      },
    })
  }
  rows.sort((x, y) => x.dueDate.localeCompare(y.dueDate))

  // An empty email is never sent, not even from here (the 2026-07-19 "0 things need your attention" incident).
  if (rows.length === 0) {
    return jsonResponse({ success: true, test: true, sent: false, action_count: 0, reason: `no open dated to-dos for this person on "${trip.name}", so no email is sent` })
  }

  const unsubscribeUrl = await unsubscribeUrlFor({ userId: user_id, secret: opts.unsubscribeSecret, functionsBaseUrl: opts.functionsBaseUrl })
  const lead = digestLead(rows.map((r) => ({ kind: r.row.chipTone === 'overdue' ? 'overdue_action' : 'action_due_7d', tripId: trip.id, tripName: trip.name, link: r.row.link as string, day: r.dueDate })), today)
  const rendered = renderDigestEmail({
    subject: lead.subject,
    cta: lead.button,
    greetingName: firstNameOf(userRow) ?? 'there',
    sections: [{
      tripName: trip.name,
      tripLink: emailLink(opts.appBaseUrl, trip.id),
      actionRows: rows.map((r) => r.row),
      otherLines: [],
      todosLink: emailLink(opts.appBaseUrl, trip.id, DEEP_LINKS.todos()),
    }],
    zoneNote: `Dates are on ${zoneTimeLabel(zone)}'s calendar.`,
    footer: { unsubscribeUrl: unsubscribePageUrl(unsubscribeUrl, opts.appBaseUrl), profileUrl: emailsProfileUrl(opts.appBaseUrl) },
  })
  if (!sender.available) {
    return jsonResponse({ success: false, error: 'no email provider configured (RESEND_API_KEY / BREVO_API_KEY unset)', subject: rendered.subject, text_preview: rendered.text })
  }
  const sent = await sendSafely(sender, { toEmail: to_email, subject: rendered.subject, text: rendered.text, html: rendered.html, unsubscribeUrl: unsubscribeUrl ?? undefined })
  if (!sent.ok) return jsonResponse({ success: false, test: true, error: 'the email provider refused or could not send the message', detail: sent.detail }, 502)
  return jsonResponse({
    success: true, test: true, sent_to_given_address: true, subject: rendered.subject, action_count: rows.length,
    list_unsubscribe_header: !!unsubscribeUrl, receipt: sent.receipt,
  })
}
