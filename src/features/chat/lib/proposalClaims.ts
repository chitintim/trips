// Server-side "already applied" state of an AI proposal (20261222120000_plan_apply.sql). Before this, the state lived only in the approver's browser, so a second
// device or a second organiser applied the same suggestion again. Each action is CLAIMED on the server before it is written; a claim that someone else already holds
// means "do not write it again". A failed write gives its claim back; a finished one records the id of the row it made, so a later action that points at it
// ("ref:<key>") still resolves after a reload or on another device. The browser's own list (applyProposal.ts: loadAppliedKeys) stays as a cache.
import { callRpc } from '../../../lib/callRpc'

export interface AppliedEntry {
  key: string
  /** The row the action created, when it created one (a new question, option, event ...). */
  createdId: string | null
}

/** Reads ai_proposals.applied_keys: [{key, at, created_id?}] (plain strings are tolerated). Anything else reads as nothing applied. */
export function readAppliedEntries(raw: unknown): AppliedEntry[] {
  if (!Array.isArray(raw)) return []
  const out: AppliedEntry[] = []
  for (const item of raw) {
    if (typeof item === 'string') out.push({ key: item, createdId: null })
    else if (item && typeof item === 'object' && typeof (item as { key?: unknown }).key === 'string') {
      const createdId = (item as { created_id?: unknown }).created_id
      out.push({ key: (item as { key: string }).key, createdId: typeof createdId === 'string' ? createdId : null })
    }
  }
  return out
}

/**
 * claimed     the caller may write the action now
 * already     someone (this device earlier, or another one) already holds the claim: do not write
 * unavailable the server has no claim function yet (the migration is not applied): fall back to this browser's own list
 */
export type ClaimResult = 'claimed' | 'already' | 'unavailable'

/** A missing function, as PostgREST words it. */
function isMissingFunction(message: string): boolean {
  return /could not find the function|schema cache|does not exist/i.test(message)
}

export async function claimProposalAction(proposalId: string, key: string): Promise<ClaimResult> {
  const { data, error } = await callRpc<boolean>('claim_proposal_action', { p_proposal_id: proposalId, p_key: key })
  if (error) {
    if (isMissingFunction(error.message)) return 'unavailable'
    throw new Error(error.message)
  }
  return data === true ? 'claimed' : 'already'
}

/** Gives a claim back after a failed write. Never throws: the worst case is a card that says "already applied" until an organiser resets the proposal. */
export async function releaseProposalAction(proposalId: string, key: string): Promise<void> {
  await callRpc<boolean>('release_proposal_action', { p_proposal_id: proposalId, p_key: key })
}

/** Remembers the row an action created. Never throws: the in-memory map still serves this session. */
export async function recordProposalCreated(proposalId: string, key: string, createdId: string): Promise<void> {
  await callRpc<boolean>('record_proposal_created', { p_proposal_id: proposalId, p_key: key, p_created_id: createdId })
}
