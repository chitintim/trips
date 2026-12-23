/** The two rows written after a suggestion was applied automatically (the share page). */
import { supabase } from '../../../lib/supabase'
import type { Json } from '../../../types/database.types'

export async function recordAutoApplied(o: { tripId: string; userId: string; proposalId: string; summary: string }, now: Date = new Date()) {
  await supabase.from('ai_proposals').update({ status: 'approved', reviewed_by: o.userId, applied_at: now.toISOString() }).eq('id', o.proposalId)
  await supabase.from('activity_feed').insert({
    trip_id: o.tripId,
    actor: o.userId,
    verb: 'proposal_auto_applied',
    entity: { type: 'ai_proposal', id: o.proposalId, label: o.summary } as unknown as Json,
    metadata: { auto_applied: true } as unknown as Json,
  })
}
