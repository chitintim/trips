// (j) "We have an answer": ONE kind, once per decided question per person. Recipients = the people who were asked (active, not declined or cancelled),
// minus whoever made the decision. Found through the poll_closed activity row (organiser decisions and automatic decisions both log it) inside the
// announce window, so old decisions are never announced afterwards. The activity row is only a HINT (any participant can write one): the
// announcement is built from the question's own stored state (buildDecisionAnnouncement). De-duplicated for good by
// chase:decision:<question>:<option>:<user>:1, and a row only counts when the email really went out (a failed send is announced again on the next run).
import { fetchAllIn } from '../_shared/fetchAll.ts'
import {
  buildDecisionAnnouncement, DECISION_KIND, type DecidedSectionRow, decisionAnnounceSince, decisionDedupeKey, decisionRecipients, recentDecisionsFromActivity,
} from './autoDecide.ts'
import { chaseScopes, isChaseableParticipant } from './chaseScope.ts'
import { isSentRow } from './send.ts'
import { firstNameOf, readInWithFallback } from './loaders.ts'
import { makeItem, type CollectCtx } from './collectChase.ts'
import type { ChaseItem } from './types.ts'

export async function collectDecisions({ db, now, appBaseUrl, trip, participants }: CollectCtx): Promise<ChaseItem[]> {
  const asked = participants.filter(isChaseableParticipant).map((p) => p.user_id)
  if (!chaseScopes(trip, now).planning || asked.length === 0) return []
  const { data: activityRows, error } = await db
    .from('activity_feed')
    .select('actor, created_at, entity, metadata')
    .eq('trip_id', trip.id)
    .eq('verb', 'poll_closed')
    .gte('created_at', decisionAnnounceSince(now))
  if (error) throw new Error(`activity: ${error.code ?? 'error'}`)
  const recent = recentDecisionsFromActivity((activityRows ?? []) as Parameters<typeof recentDecisionsFromActivity>[0], now)
  if (recent.length === 0) return []

  const sections = await readInWithFallback<Omit<DecidedSectionRow, 'options'>>(db, 'planning_sections', 'id, title, status, metadata', null, 'id', recent.map((r) => r.sectionId))
  const options = await readInWithFallback<{ id: string; section_id: string; title: string; status: string; price: number | null; currency: string | null; price_type: string | null }>(
    db, 'options', 'id, section_id, title, status, price, currency, price_type', null, 'section_id', sections.map((s) => s.id))
  const decided: DecidedSectionRow[] = sections.map((s) => ({ ...s, options: options.filter((o) => o.section_id === s.id) }))

  // "<Name> is booking it": only when a real, still-open Book to-do exists.
  const followupBySection = new Map<string, string>()
  for (const d of decided) {
    const f = d.metadata && typeof d.metadata === 'object' && !Array.isArray(d.metadata) ? (d.metadata as Record<string, unknown>).followup_action_id : null
    if (typeof f === 'string') followupBySection.set(d.id, f)
  }
  const bookerBySection = new Map<string, string>()
  if (followupBySection.size > 0) {
    const actions = await readInWithFallback<{ id: string; assigned_to: string | null; completed_at: string | null }>(db, 'trip_actions', 'id, assigned_to, completed_at', null, 'id', [...followupBySection.values()])
    const openAssignee = new Map(actions.filter((a) => !a.completed_at && a.assigned_to).map((a) => [a.id, a.assigned_to as string]))
    const users = await readInWithFallback<{ id: string; first_name: string | null; full_name: string | null }>(db, 'users', 'id, first_name, full_name', null, 'id', [...new Set(openAssignee.values())])
    const nameOf = new Map(users.map((u) => [u.id, firstNameOf(u)]))
    for (const [sectionId, actionId] of followupBySection) {
      const who = openAssignee.get(actionId)
      const name = who ? nameOf.get(who) : null
      if (name) bookerBySection.set(sectionId, name)
    }
  }

  const announcements: Array<{ r: (typeof recent)[number]; ann: NonNullable<ReturnType<typeof buildDecisionAnnouncement>> }> = []
  for (const r of recent) {
    const section = decided.find((d) => d.id === r.sectionId)
    if (!section) continue
    const ann = buildDecisionAnnouncement(section, appBaseUrl, trip.id, bookerBySection.get(section.id) ?? null, r.optionId)
    if (ann) announcements.push({ r, ann })
  }
  const keys = announcements.flatMap(({ ann }) => asked.map((u) => decisionDedupeKey(ann.sectionId, ann.optionId, u)))
  const already = new Set<string>()
  if (keys.length > 0) {
    const rows = await fetchAllIn<{ dedupe_key: string; status?: string | null; channel?: string | null }>(keys, (part, from, to) =>
      db.from('notifications').select('dedupe_key, status, channel').in('dedupe_key', part).order('dedupe_key').range(from, to))
    for (const row of rows) if (isSentRow(row)) already.add(row.dedupe_key)
  }

  const out: ChaseItem[] = []
  for (const { r, ann } of announcements) {
    for (const uid of decisionRecipients(asked, r.actor)) {
      const key = decisionDedupeKey(r.sectionId, ann.optionId, uid)
      if (already.has(key)) continue
      out.push(makeItem(trip, uid, DECISION_KIND, 'planning_section', r.sectionId, `We have an answer: ${ann.headline}`, ann.link, {
        dedupeKey: key,
        title: `We have an answer: ${ann.headline}`,
        decision: { headline: ann.headline, details: ann.details },
      }))
    }
  }
  return out
}
