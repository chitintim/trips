/**
 * MANUAL MIRROR of src/features/decisions/lib/autoDecide.ts (Deno edge functions cannot import from src/).
 * Keep the code identical; only import specifiers and comments may differ.
 * Enforced by scripts/check-contract-drift.mjs. The edge-side readers: the assistant's read tool
 * (trip-chat/tools/read/questions.ts) and auto-chase/autoDecide.ts.
 */
/**
 * THE ONE RULE for who counts in a question, and what the scheduled job does with it.
 *
 * WHO COUNTS. A person's answer counts when they are on the trip's roster, active, and have not
 * declined or cancelled (`isAnswerer`, the same rule as "N of M answered"). Someone who left (no
 * roster row), was removed (active = false), declined or cancelled counts for nothing: not in the
 * tallies, not in the "Leading" label, not in the Decide pre-selection and not in the job.
 * Pending, interested, conditional and waitlisted people DO count: they have not said they are out.
 *
 * WHO IS ASKED (the quorum only). "How many answered" and "out of how many" are the people in "N of M answered" (`countedPeople('question', ...)`):
 * those above, less anybody who has never answered "Are you coming?" on a trip that tracks replies and has not started. Their votes still count in the tally.
 *
 * Every layer implements this rule once and is checked against the SAME cases
 * (supabase/functions/_shared/decisions/decisionParityCases.json): this file (client, vitest) and
 * its edge mirror (Deno), and the SQL `question_vote_tally(.., true)` / `auto_decide_question`
 * (pglite part 96a_decide.mjs). The assistant's read tool imports the edge mirror.
 *
 * WHAT THE JOB DECIDES (`public.auto_decide_question`): `autoDecideOutcome` is its executable
 * specification (the job itself runs in SQL). The SQL is NARROWER than resolveWinner on purpose:
 *   - it never decides a tie (resolveWinner would apply tie-breaks and flag `tied`; the job leaves a
 *     tie to an organiser), so it needs no tie-break;
 *   - it never decides when nobody answered;
 *   - ranked questions with a NULL-rank vote are skipped ('ranked_null_rank');
 *   - Own-choice questions, the Ideas bucket, questions that already have a booked option, date
 *     polls, finished trips, questions with no deadline / a deadline in the future, and trips with
 *     chase_settings.auto_decide = false are skipped;
 *   - an old-style `selections` row on a group choice is an answer too, and counts for its option except on a ranked question, as on the card;
 *   - enough of the people ASKED must have answered (a live vote or selection, or "No preference"): the question's own `quorum` when it has one, otherwise
 *     half of them (rounded up), never fewer than two unless only one person is asked.
 *   - (SQL only: a question whose answer-by time passed before migration 20261230130000 keeps the older rule; this file is the current one.)
 * Whenever it DOES decide, resolveWinner (on in-scope votes) returns the same option with tied = false.
 *
 * RANKS ARE AN ORDER, NOT VALUES. A voter's live ranked choices are scored by their position (first
 * = n points, last = 1), so a gap left by a cancelled option (ranks 1, 3) changes nothing.
 */
import type { Json } from '../todos/deps/json.ts'
import type { ResolverOption, ResolverVote } from '../todos/deps/resolveDecision.ts'
import { isIdeasBucket } from '../ideasBucket.ts'
import { isAnswerer, outvotedPickers } from '../answers/answers.ts'
import { countedPeople, type HoldTrip } from '../todos/counted.ts'
import type { InScopeCandidate } from '../todos/deps/inScopePeople.ts'

export type AutoDecideSkip =
  | 'already_decided'
  | 'trip_finished'
  | 'auto_decide_off'
  | 'own_choice'
  | 'no_deadline'
  | 'deadline_not_passed'
  | 'no_options'
  | 'date_poll'
  | 'ranked_null_rank'
  | 'no_answers'
  | 'ideas_bucket'
  | 'already_booked'
  | 'not_enough_answers'

export type AutoDecideOutcome =
  | { decided: true; optionId: string }
  | { decided: false; tied: true; tiedOptionIds: string[] }
  | { decided: false; skipped: 'not_enough_answers'; answered: number; needed: number }
  | { decided: false; skipped: Exclude<AutoDecideSkip, 'not_enough_answers'> }

/** The columns of trip_participants the rule reads. */
export interface AutoDecidePerson {
  user_id: string
  active: boolean | null
  confirmation_status: string | null
}

/** In scope = on the roster, active and not declined/cancelled (the one rule; see the file header). */
export function isInScope(p: InScopeCandidate): boolean {
  return isAnswerer(p)
}

/** The people whose answers count. Anyone not on this list (they left, declined, cancelled or were removed) counts for nothing. */
export function inScopeUserIds(participants: ReadonlyArray<InScopeCandidate>): Set<string> {
  return new Set(participants.filter(isInScope).map((p) => p.user_id))
}

/** Keep only the votes of people who count. A voter with no roster row (they left) does not count. */
export function inScopeVotes<V extends { user_id: string }>(votes: ReadonlyArray<V>, participants: ReadonlyArray<InScopeCandidate>): V[] {
  const ok = inScopeUserIds(participants)
  return votes.filter((v) => ok.has(v.user_id))
}

/**
 * What a group question's standing is read from: the votes on live options of people who count, plus each old-style selection of theirs as one
 * approval (not on a ranked question), once per person and option. The card, the Decide sheet, the organiser's "Tie" to-do and the database
 * (question_answer_tally) agree on this, and so does every other tally (Plan, Today, Your cost, the assistant). On an Own choice question a selection
 * is that person's own pick, not a vote for the group, so it is not added. `participants` absent or empty = not loaded, so nobody is left out.
 * On a one-choice question a person's vote wins over a selection they left behind (`outvotedPickers`).
 *
 * A COMPLETED question adds no selections: what it decided is the recorded winner, else what the votes say. Old selections never name a winner
 * after the fact, so a question closed with selections only stays closed without a decision.
 */
export function answerVotes<V extends { option_id: string; user_id: string }, S extends { user_id: string }>(
  section: { status?: string | null; voting_method?: string | null; metadata?: Json | null; options: ReadonlyArray<{ id: string; status?: string | null; selections?: ReadonlyArray<S> | null }> },
  votes: ReadonlyArray<V>,
  participants?: ReadonlyArray<InScopeCandidate>
): Array<V | (S & { option_id: string; rank: null })> {
  const live = section.options.filter((o) => o.status !== 'cancelled')
  const ids = new Set(live.map((o) => o.id))
  const onSection = votes.filter((v) => ids.has(v.option_id))
  const outvoted = outvotedPickers(section, onSection)
  const picks =
    section.status === 'completed' || section.voting_method === 'ranked' || (isObject(section.metadata) && section.metadata.decision_shape === 'personal')
      ? []
      : live.flatMap((o) =>
          (o.selections ?? [])
            .filter((s) => !outvoted.has(s.user_id) && !onSection.some((v) => v.option_id === o.id && v.user_id === s.user_id))
            .map((s) => ({ ...s, option_id: o.id, rank: null }))
        )
  const all = [...onSection, ...picks]
  return participants?.length ? inScopeVotes(all, participants) : all
}

/** `answerVotes` over several questions at once, as one list: what a screen that goes through many questions counts from. */
export function answerVotesForAll<V extends { option_id: string; user_id: string }, S extends { user_id: string }>(
  sections: ReadonlyArray<Parameters<typeof answerVotes<V, S>>[0]>,
  votes: ReadonlyArray<V>,
  participants?: ReadonlyArray<InScopeCandidate>
): Array<V | (S & { option_id: string; rank: null })> {
  return sections.flatMap((s) => answerVotes(s, votes, participants))
}

/**
 * How many answers a question needs before the job may decide it: its own quorum exactly as typed, else half the people asked (rounded up), never
 * fewer than two unless only one is asked. With nobody asked it is 1, which nobody can meet.
 */
export function answersNeeded(quorum: number | null | undefined, askedCount: number): number {
  return quorum && quorum > 0 ? quorum : Math.max(1, Math.min(askedCount, Math.max(2, Math.ceil(askedCount / 2))))
}

export interface AutoDecideInput {
  section: {
    title: string
    status: string
    metadata: Json | null
    voting_method: string | null
    vote_deadline: string | null
    /** planning_sections.quorum (people needed before it may decide). */
    quorum?: number | null
    options: ResolverOption[]
  }
  /** trip_participants of the trip (everyone, in or out of scope). */
  participants: AutoDecidePerson[]
  /** trips.status. */
  tripStatus: string
  /** trips.chase_settings (jsonb, nullable). */
  chaseSettings: Json | null
  /** option_votes rows of the question (any option; non-live ones are ignored). */
  votes: ResolverVote[]
  /** question_passes rows of the question. */
  passes?: ReadonlyArray<{ user_id: string; kind: string }>
  /** selections rows of the question (old-style answers on a group choice; any option, non-live ones are ignored). */
  selections?: ReadonlyArray<{ option_id: string; user_id: string }>
  /** The trip's reply settings and dates (who is asked). Absent = the trip does not track replies. */
  trip?: Omit<HoldTrip, 'status'>
  now: Date
}

const OFF_VALUES = new Set(['false', 'off', 'no', '0'])

/** chase_settings.auto_decide: ABSENT or anything but false/"false"/"off"/"no"/"0" is ON (owner default). */
export function isAutoDecideEnabled(chaseSettings: Json | null | undefined): boolean {
  if (!chaseSettings || typeof chaseSettings !== 'object' || Array.isArray(chaseSettings)) return true
  const v = (chaseSettings as Record<string, Json | undefined>).auto_decide
  if (v === undefined || v === null) return true
  return !OFF_VALUES.has(String(v).toLowerCase())
}

function isObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}

/** Mirror of question_vote_tally: score per live option (ranks by position), plus the live NULL-rank vote count. */
export function scoreVotes(
  liveOptionIds: string[],
  votes: ResolverVote[],
  method: string | null
): { scores: Map<string, number>; nullRankVotes: number } {
  const live = new Set(liveOptionIds)
  const lv = votes.filter((v) => live.has(v.option_id))
  const scores = new Map<string, number>(liveOptionIds.map((id) => [id, 0]))
  if (method !== 'ranked') {
    for (const v of lv) scores.set(v.option_id, (scores.get(v.option_id) ?? 0) + 1)
    return { scores, nullRankVotes: 0 }
  }
  const byVoter = new Map<string, ResolverVote[]>()
  for (const v of lv) {
    if (v.rank == null) continue
    byVoter.set(v.user_id, [...(byVoter.get(v.user_id) ?? []), v])
  }
  for (const list of byVoter.values()) {
    const ordered = [...list].sort((x, y) => x.rank! - y.rank! || (x.option_id < y.option_id ? -1 : 1))
    ordered.forEach((v, i) => scores.set(v.option_id, (scores.get(v.option_id) ?? 0) + (ordered.length - i)))
  }
  return { scores, nullRankVotes: lv.filter((v) => v.rank == null).length }
}

/** What auto_decide_question does for this input. */
export function autoDecideOutcome(input: AutoDecideInput): AutoDecideOutcome {
  const { section } = input
  if (section.status === 'completed') return { decided: false, skipped: 'already_decided' }
  if (input.tripStatus === 'trip_completed') return { decided: false, skipped: 'trip_finished' }
  if (!isAutoDecideEnabled(input.chaseSettings)) return { decided: false, skipped: 'auto_decide_off' }
  if (isObject(section.metadata) && section.metadata.decision_shape === 'personal') return { decided: false, skipped: 'own_choice' }
  if (isIdeasBucket(section)) return { decided: false, skipped: 'ideas_bucket' }
  if (section.options.some((o) => o.status === 'booked')) return { decided: false, skipped: 'already_booked' }
  if (!section.vote_deadline) return { decided: false, skipped: 'no_deadline' }
  if (new Date(section.vote_deadline).getTime() > input.now.getTime()) return { decided: false, skipped: 'deadline_not_passed' }

  const live = section.options.filter((o) => o.status !== 'cancelled')
  if (live.length === 0) return { decided: false, skipped: 'no_options' }
  const hasDateRange = (o: ResolverOption) => isObject(o.metadata) && isObject(o.metadata.date_range)
  if (section.title.trim().toLowerCase() === 'trip dates' || live.some(hasDateRange)) return { decided: false, skipped: 'date_poll' }

  const asked = new Set(
    (input.trip
      ? countedPeople('question', { ...input.trip, status: input.tripStatus as HoldTrip['status'] }, input.participants, input.now)
      : input.participants.filter(isInScope)
    ).map((p) => p.user_id)
  )
  const votes = inScopeVotes(input.votes, input.participants)
  const liveIds = new Set(live.map((o) => o.id))
  const picks = inScopeVotes(input.selections ?? [], input.participants).filter((s) => liveIds.has(s.option_id))
  // a ranked question orders votes only; otherwise a selection is one more approval, once per person and option (on one choice, a vote wins over it)
  const outvoted = outvotedPickers(section, votes)
  const approvals =
    section.voting_method === 'ranked'
      ? []
      : picks.filter((s) => !outvoted.has(s.user_id) && !votes.some((v) => v.option_id === s.option_id && v.user_id === s.user_id)).map((s) => ({ option_id: s.option_id, user_id: s.user_id, rank: null }))
  const { scores, nullRankVotes } = scoreVotes(
    live.map((o) => o.id),
    [...votes, ...approvals],
    section.voting_method
  )
  if (nullRankVotes > 0) return { decided: false, skipped: 'ranked_null_rank' }
  const top = Math.max(...scores.values())
  if (!(top > 0)) return { decided: false, skipped: 'no_answers' }

  const answerers = [
    ...votes.filter((x) => liveIds.has(x.option_id)).map((x) => x.user_id),
    ...picks.map((s) => s.user_id),
    ...(input.passes ?? []).filter((p) => p.kind === 'no_preference').map((p) => p.user_id),
  ]
  const answered = new Set(answerers.filter((u) => asked.has(u))).size
  const needed = answersNeeded(section.quorum, asked.size)
  if (answered < needed) return { decided: false, skipped: 'not_enough_answers', answered, needed }

  const leaders = [...scores.entries()].filter(([, s]) => s === top).map(([id]) => id)
  if (leaders.length > 1) return { decided: false, tied: true, tiedOptionIds: leaders }
  return { decided: true, optionId: leaders[0] }
}
