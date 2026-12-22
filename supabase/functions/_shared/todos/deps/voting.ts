/**
 * MANUAL MIRROR of src/features/decisions/lib/voting.ts (Deno edge functions cannot import from src/).
 * Keep the code identical; only import specifiers and comments may differ.
 * Enforced by scripts/check-contract-drift.mjs.
 */
/**
 * Poll voting mechanics (plan §7): tally by voting_method, deadline/quorum
 * auto-close detection (client computes, organizer confirms — we never
 * silently mutate section state from here), and hidden-until-close vote
 * visibility rules.
 */
import type { OptionVote } from './planningTypes.ts'

export type VotingMethod = 'single' | 'approval' | 'ranked'

export interface OptionTally {
  optionId: string
  /** Raw vote count (single/approval) or Borda-style score (ranked). */
  score: number
  voterIds: string[]
  /** Ranked only: how many voters have this option as their first choice (0 otherwise). */
  firstPlaces: number
}

/**
 * Tally votes for a set of options under one section.
 * - single/approval: score = number of votes (a user can only have one row
 *   per option per the option_votes unique constraint; approval allows
 *   voting for multiple options, single is enforced client-side to one
 *   option at a time when casting).
 * - ranked: classic Borda count on each voter's ORDER of live choices:
 *   n choices score n, n-1, ... 1. Ranks are an order, not values, so a gap
 *   (ranks 1 and 3 after the 2nd choice was cancelled) changes nothing. Votes
 *   on options that are not in `optionIds` are ignored.
 *   Ties are broken by `firstPlaces` (see resolveDecision).
 */
export function tallyVotes(optionIds: string[], votes: OptionVote[], method: VotingMethod): OptionTally[] {
  const byOption = new Map<string, OptionVote[]>(optionIds.map((id) => [id, []]))
  for (const v of votes) {
    if (byOption.has(v.option_id)) byOption.get(v.option_id)!.push(v)
  }

  if (method !== 'ranked') {
    return optionIds.map((optionId) => {
      const optionVotes = byOption.get(optionId) || []
      return { optionId, score: optionVotes.length, voterIds: optionVotes.map((v) => v.user_id), firstPlaces: 0 }
    })
  }

  // Ranked: each voter's live votes in order (stored rank first; legacy votes saved with `rank = null`
  // count in the order they were cast, after the ranked ones). Position, not the stored number, is the weight.
  const position = rankPositions(optionIds, votes)
  return optionIds.map((optionId) => {
    const optionVotes = byOption.get(optionId) || []
    let score = 0
    let firstPlaces = 0
    for (const v of optionVotes) {
      const at = position.get(v)
      if (!at) continue
      score += at.of - at.place + 1
      if (at.place === 1) firstPlaces++
    }
    return { optionId, score, voterIds: optionVotes.map((v) => v.user_id), firstPlaces }
  })
}

/** Each ranked vote's place (1 = first choice) among that voter's votes on `optionIds`, and how many such votes they have. */
function rankPositions(optionIds: string[], votes: OptionVote[]): Map<OptionVote, { place: number; of: number }> {
  const live = new Set(optionIds)
  const out = new Map<OptionVote, { place: number; of: number }>()
  const byVoter = new Map<string, Array<{ v: OptionVote; i: number }>>()
  votes.forEach((v, i) => {
    if (!live.has(v.option_id)) return
    if (!byVoter.has(v.user_id)) byVoter.set(v.user_id, [])
    byVoter.get(v.user_id)!.push({ v, i })
  })
  for (const list of byVoter.values()) {
    list.sort(
      (a, b) =>
        (a.v.rank == null ? 1 : 0) - (b.v.rank == null ? 1 : 0) ||
        (a.v.rank ?? 0) - (b.v.rank ?? 0) ||
        (a.v.created_at ?? '').localeCompare(b.v.created_at ?? '') ||
        a.i - b.i
    )
    list.forEach(({ v }, k) => out.set(v, { place: k + 1, of: list.length }))
  }
  return out
}

/**
 * One-line instruction for a vote question, making the pick-ONE vs
 * pick-MULTIPLE semantics explicit on every voting surface (mobile-first
 * clarity ask): 'single' is radio-style (one choice, a new vote replaces
 * the old), 'approval' is checkbox-style (vote for as many as you like),
 * 'ranked' orders preferences.
 */
export function votingInstruction(method: VotingMethod): string {
  switch (method) {
    case 'approval':
      return 'Choose all that apply'
    case 'ranked':
      return 'Rank your favourites — tap in order of preference'
    default:
      return 'Choose one'
  }
}

/**
 * The caller's existing vote ids on OTHER options in the same section —
 * what a 'single' (radio-style) cast must replace. Empty for approval/
 * ranked, where stacking votes across options is the point.
 */
export function replaceableSiblingVoteIds(
  sectionOptionIds: string[],
  votes: OptionVote[],
  userId: string,
  castOptionId: string,
  method: VotingMethod
): string[] {
  if (method !== 'single') return []
  const optionIds = new Set(sectionOptionIds)
  return votes.filter((v) => v.user_id === userId && v.option_id !== castOptionId && optionIds.has(v.option_id)).map((v) => v.id)
}

/**
 * Raw tally leader. Ties resolve to the EARLIEST entry in `tallies` (the
 * sort is stable), i.e. caller-supplied option order -- deterministic for a
 * fixed input but not a decision rule. Anything that records or acts on a
 * winner must use resolveWinner() in ./resolveDecision instead.
 */
export function getWinner(tallies: OptionTally[]): OptionTally | null {
  if (tallies.length === 0) return null
  const sorted = [...tallies].sort((a, b) => b.score - a.score)
  if (sorted[0].score === 0) return null
  return sorted[0]
}

export interface AutoCloseCheck {
  shouldClose: boolean
  reason: 'deadline_passed' | 'quorum_met' | null
}

/**
 * Client-side computation of whether a poll is ready to auto-close.
 * Per plan §7: "auto-close and announce the winner; organizer can
 * override" — this function only reports readiness, it never mutates
 * anything. The UI surfaces a banner/action for the organizer to confirm.
 */
export function checkAutoClose(
  section: { vote_deadline: string | null; quorum: number | null },
  distinctVoterCount: number,
  now: number = Date.now()
): AutoCloseCheck {
  if (section.vote_deadline && new Date(section.vote_deadline).getTime() <= now) {
    return { shouldClose: true, reason: 'deadline_passed' }
  }
  if (section.quorum && distinctVoterCount >= section.quorum) {
    return { shouldClose: true, reason: 'quorum_met' }
  }
  return { shouldClose: false, reason: null }
}

/**
 * Vote visibility per plan §7 (hide_votes_until_close default true):
 * before close, a participant sees only their own vote + the total vote
 * count (not the breakdown); after close (deadline passed, organizer
 * closed -- `status === 'completed'` -- or hide_votes_until_close is false),
 * full breakdown is visible.
 */
export function areVotesVisible(
  section: { vote_deadline: string | null; hide_votes_until_close: boolean; status?: string | null },
  now: number = Date.now()
): boolean {
  if (section.status === 'completed') return true
  if (!section.hide_votes_until_close) return true
  if (section.vote_deadline && new Date(section.vote_deadline).getTime() <= now) return true
  return false
}
