/** The two rows written after a suggestion was applied automatically (the share page). */
import type { Json } from '../../../types/database.types'

export function buildProposalApproved(userId: string, now: Date = new Date()) {
  return { status: 'approved', reviewed_by: userId, applied_at: now.toISOString() }
}

export function buildAutoApplyActivity(tripId: string, userId: string, proposalId: string, summary: string) {
  return {
    trip_id: tripId,
    actor: userId,
    verb: 'proposal_auto_applied',
    entity: { type: 'ai_proposal', id: proposalId, label: summary } as unknown as Json,
    metadata: { auto_applied: true } as unknown as Json,
  }
}
