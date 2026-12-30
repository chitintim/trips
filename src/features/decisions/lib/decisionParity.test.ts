import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { answersNeeded, autoDecideOutcome, inScopeUserIds, inScopeVotes, scoreVotes, type AutoDecideInput } from './autoDecide'
import { tallyVotes, type VotingMethod } from './voting'
import { resolveWinner, type ResolverVote } from './resolveDecision'
import { buildAnswerControlModel } from './answerModel'
import { countedPeople } from '../../../lib/todos/counted'
import { section as fixtureSection, option as fixtureOption, vote as fixtureVote } from './answerFixtures'

/**
 * "Who counts in a question": the client against the shared corpus (supabase/functions/_shared/decisions/decisionParityCases.json).
 * The Deno test next to the edge mirror and the pglite part 96a_decide.mjs (question_vote_tally, auto_decide_question) read the same
 * file and expect the same scores, leaders and job outcomes. The client's display path (card tallies and the "Leading" label) is
 * checked against it too.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any
const corpus = JSON.parse(readFileSync(resolve(__dirname, '../../../../supabase/functions/_shared/decisions/decisionParityCases.json'), 'utf8')) as { cases: Any[] }
const table = JSON.parse(readFileSync(resolve(__dirname, '../../../../supabase/functions/_shared/decisions/answersNeededTable.json'), 'utf8')) as { rows: Any[] }
const NOW = new Date('2026-11-18T12:00:00Z')

function build(c: Any) {
  const participants = c.people.map((p: Any) => ({ user_id: p.user, active: p.active, confirmation_status: p.status }))
  const options = c.options.map((o: Any, i: number) => ({ id: o.id, status: o.status, order_index: i, created_at: '2026-11-01T00:00:00Z' }))
  const votes = c.votes.map((v: Any) => ({ option_id: v.option, user_id: v.user, rank: v.rank }))
  return { participants, options, votes }
}

/** The corpus' "replies" / "started" as the trip the app reads. */
function replyTrip(c: Any) {
  return { confirmation_enabled: c.replies === true, start_date: c.started ? '2026-11-01' : '2026-12-20', end_date: '2026-12-27' }
}

describe('the number of answers needed (client)', () => {
  // every number asked against every number of answers (answersNeededTable.json, also run against the database by pglite 96a)
  for (const row of table.rows as Any[]) {
    for (const [typed, needed] of row.needed as Array<[number, number]>) {
      it(`needed table (client): ${row.asked} asked, typed ${typed}`, () => {
        expect(answersNeeded(typed || null, row.asked)).toEqual(needed)
        // one invited person who has not replied is on every trip; they vote only when nobody is asked
        const participants = [...Array(row.asked).keys()].map((n) => ({ user_id: `p${n}`, active: true, confirmation_status: 'confirmed' }))
        participants.push({ user_id: 'held', active: true, confirmation_status: 'pending' })
        for (let answers = 0; answers <= row.asked; answers++) {
          const voters = row.asked === 0 ? ['held'] : participants.slice(0, answers).map((p) => p.user_id)
          const got = autoDecideOutcome({
            section: { title: 'Where to stay', status: 'in_progress', metadata: null, voting_method: 'single', vote_deadline: '2026-11-10T00:00:00Z', quorum: typed || null, options: [{ id: 'a', status: 'available', order_index: 0, created_at: '2026-11-01T00:00:00Z' }] },
            participants,
            tripStatus: 'booking_details',
            chaseSettings: null,
            votes: voters.map((user_id) => ({ option_id: 'a', user_id, rank: null })),
            trip: { confirmation_enabled: true, start_date: '2026-12-20', end_date: '2026-12-27' },
            now: NOW,
          })
          expect(got).toEqual(voters.length === 0 ? { decided: false, skipped: 'no_answers' } : answers >= needed ? { decided: true, optionId: 'a' } : { decided: false, skipped: 'not_enough_answers', answered: answers, needed })
        }
      })
    }
  }
})

describe('decision parity corpus (client)', () => {
  it('has the cases the plan names', () => {
    expect(corpus.cases.length).toBeGreaterThanOrEqual(20)
  })

  it.each(corpus.cases.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    const { participants, options, votes } = build(c)
    const live = options.filter((o: Any) => o.status !== 'cancelled')
    const liveIds = live.map((o: Any) => o.id)
    const mine = inScopeVotes(votes as ResolverVote[], participants)
    expect(inScopeUserIds(participants).size).toBe(c.expect.inScope)

    if (c.expect.scores) {
      expect(Object.fromEntries(scoreVotes(liveIds, mine, c.method).scores)).toEqual(c.expect.scores)
      const tallied = tallyVotes(liveIds, mine as never, c.method as VotingMethod)
      expect(Object.fromEntries(tallied.map((t) => [t.optionId, t.score]))).toEqual(c.expect.scores)
      const top = Math.max(...(Object.values(c.expect.scores) as number[]))
      const w = resolveWinner({ status: 'in_progress', metadata: null, voting_method: c.method, options }, mine)
      if (top > 0) expect([...(w.tiedOptionIds.length ? w.tiedOptionIds : [w.optionId])].sort()).toEqual(c.expect.leaders)
      else expect(w.optionId).toBeNull()
    }

    const input: AutoDecideInput = {
      section: { title: 'Where to stay', status: 'in_progress', metadata: null, voting_method: c.method, vote_deadline: '2026-11-10T00:00:00Z', quorum: c.quorum, options },
      participants,
      tripStatus: 'booking_details',
      chaseSettings: null,
      votes,
      passes: (c.passes ?? []).map((p: Any) => ({ user_id: p.user, kind: p.kind })),
      selections: (c.selections ?? []).map((s: Any) => ({ option_id: s.option, user_id: s.user })),
      trip: replyTrip(c),
      now: NOW,
    }
    const got = autoDecideOutcome(input)
    const want = c.expect.autoDecide
    if (want.decided) expect(got).toEqual({ decided: true, optionId: want.decided })
    else if (want.tied) expect('tiedOptionIds' in got ? [...got.tiedOptionIds].sort() : got).toEqual(want.tied)
    else expect('skipped' in got ? got.skipped : got).toEqual(want.skipped)
    const asked = countedPeople('question', { ...replyTrip(c), status: 'booking_details' }, participants, NOW)
    expect(asked.length).toBe(c.expect.asked ?? c.expect.inScope)
    expect(answersNeeded(c.quorum, asked.length)).toBe(c.expect.needed)
    if ('skipped' in got && got.skipped === 'not_enough_answers') expect([got.answered, got.needed]).toEqual([c.expect.answered, c.expect.needed])
  })

  it('the card (answer control) counts the same people as the corpus, with and without the roster', () => {
    for (const c of corpus.cases) {
      if (!c.expect.scores || c.method === 'ranked') continue
      const { participants, votes } = build(c)
      const sec = fixtureSection('s1', {
        voting_method: c.method,
        options: c.options.map((o: Any, i: number) => fixtureOption(o.id, o.id.slice(-2), { status: o.status, order_index: i })),
      })
      const viewer = { userId: 'nobody', tripFinished: false }
      const modelVotes = votes.map((v: Any, i: number) => fixtureVote(`v${i}`, v.option_id, v.user_id, v.rank))
      const scoped = buildAnswerControlModel({ section: sec, viewer, votes: modelVotes, passes: [], participants, now: NOW.getTime() })
      const live = c.options.filter((o: Any) => o.status !== 'cancelled')
      expect(Object.fromEntries(scoped.rows.map((r) => [r.optionId, r.count])), c.name).toEqual(Object.fromEntries(live.map((o: Any) => [o.id, c.expect.scores[o.id]])))
      // The "Leading" label never names an option only out-of-scope people picked.
      if (c.expect.leaders.length === 1 && Math.max(...(Object.values(c.expect.scores) as number[])) > 0) expect(scoped.rows.filter((r) => r.leading).map((r) => r.optionId), c.name).toEqual(c.expect.leaders)
      // Without a roster (still loading) nothing is dropped.
      const unscoped = buildAnswerControlModel({ section: sec, viewer, votes: modelVotes, passes: [], now: NOW.getTime() })
      const raw = live.map((o: Any) => votes.filter((v: Any) => v.option_id === o.id).length)
      expect(unscoped.rows.map((r) => r.count), c.name).toEqual(raw)
    }
  })

  it('BUG-PLAN-07 repro: three people for Osaka, a person who then declined plus two others for Kyoto', () => {
    const sec = fixtureSection('s1', { options: [fixtureOption('osaka', 'Osaka'), fixtureOption('kyoto', 'Kyoto')] })
    const people = ['a', 'b', 'c', 'd', 'e', 'f'].map((u) => ({ user_id: u, active: true, confirmation_status: u === 'd' ? 'declined' : 'confirmed' }))
    const votes = [['a', 'osaka'], ['b', 'osaka'], ['c', 'osaka'], ['d', 'kyoto'], ['e', 'kyoto'], ['f', 'kyoto']].map(([u, o], i) => fixtureVote(`v${i}`, o, u))
    const model = buildAnswerControlModel({ section: sec, viewer: { userId: 'a', tripFinished: false }, votes, passes: [], participants: people, now: NOW.getTime() })
    expect(model.results.leaderLabel).toBe('Leading: Osaka (3)')
    expect(model.rows.map((r) => [r.optionId, r.count])).toEqual([['osaka', 3], ['kyoto', 2]])
  })
})
