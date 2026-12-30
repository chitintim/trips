/**
 * The edge copy of the "who counts in a question" rule against the shared corpus (decisionParityCases.json). The client (vitest,
 * src/features/decisions/lib/decisionParity.test.ts) and the database (pglite part 96a_decide.mjs -> question_vote_tally and
 * auto_decide_question) read the very same file and expect the very same scores, leaders and job outcomes.
 *
 * Run: npx -y deno test --no-lock --allow-read --node-modules-dir=none supabase/functions/_shared/decisions/decisionParity.test.ts
 */
import { assert, assertEquals } from 'jsr:@std/assert@1'
import { answersNeeded, autoDecideOutcome, inScopeUserIds, inScopeVotes, scoreVotes, type AutoDecideInput } from './autoDecide.ts'
import { tallyVotes, type VotingMethod } from '../todos/deps/voting.ts'
import { resolveWinner, type ResolverVote } from '../todos/deps/resolveDecision.ts'
import corpus from './decisionParityCases.json' with { type: 'json' }
import table from './answersNeededTable.json' with { type: 'json' }

// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any

const NOW = new Date('2026-11-18T12:00:00Z')

function build(c: Any) {
  const participants = c.people.map((p: Any) => ({ user_id: p.user, active: p.active, confirmation_status: p.status }))
  const options = c.options.map((o: Any, i: number) => ({ id: o.id, status: o.status, order_index: i, created_at: '2026-11-01T00:00:00Z' }))
  const votes = c.votes.map((v: Any) => ({ option_id: v.option, user_id: v.user, rank: v.rank }))
  return { participants, options, votes }
}

Deno.test('the corpus has the cases the plan names', () => {
  assert(corpus.cases.length >= 20)
})

for (const c of corpus.cases as Any[]) {
  Deno.test(`decision parity (edge): ${c.name}`, () => {
    const { participants, options, votes } = build(c)
    const live = options.filter((o: Any) => o.status !== 'cancelled')
    const liveIds = live.map((o: Any) => o.id)
    const mine = inScopeVotes(votes as ResolverVote[], participants)
    assertEquals(inScopeUserIds(participants).size, c.expect.inScope)

    if (c.expect.scores) {
      const scored = scoreVotes(liveIds, mine, c.method)
      assertEquals(Object.fromEntries(scored.scores), c.expect.scores)
      const tallied = tallyVotes(liveIds, mine as never, c.method as VotingMethod)
      assertEquals(Object.fromEntries(tallied.map((t) => [t.optionId, t.score])), c.expect.scores)
      const top = Math.max(...Object.values(c.expect.scores) as number[])
      const w = resolveWinner({ status: 'in_progress', metadata: null, voting_method: c.method, options }, mine)
      if (top > 0) assertEquals([...w.tiedOptionIds.length ? w.tiedOptionIds : [w.optionId]].sort(), c.expect.leaders)
      else assertEquals(w.optionId, null)
    }

    const input: AutoDecideInput = {
      section: { title: 'Where to stay', status: 'in_progress', metadata: null, voting_method: c.method, vote_deadline: '2026-11-10T00:00:00Z', quorum: c.quorum, options },
      participants,
      tripStatus: 'booking_details',
      chaseSettings: null,
      votes,
      passes: (c.passes ?? []).map((p: Any) => ({ user_id: p.user, kind: p.kind })),
      selections: (c.selections ?? []).map((s: Any) => ({ option_id: s.option, user_id: s.user })),
      trip: { confirmation_enabled: c.replies === true, start_date: c.started ? '2026-11-01' : '2026-12-20', end_date: '2026-12-27' },
      now: NOW,
    }
    const got = autoDecideOutcome(input)
    const want = c.expect.autoDecide
    if (want.decided) assertEquals(got, { decided: true, optionId: want.decided })
    else if (want.tied) assertEquals('tiedOptionIds' in got ? [...got.tiedOptionIds].sort() : got, want.tied)
    else assertEquals('skipped' in got ? got.skipped : got, want.skipped)
    assertEquals(answersNeeded(c.quorum, c.expect.asked ?? c.expect.inScope), c.expect.needed)
    if ('skipped' in got && got.skipped === 'not_enough_answers') assertEquals([got.answered, got.needed], [c.expect.answered, c.expect.needed])
  })
}

// every number asked against every number of answers (answersNeededTable.json, also run against the database by pglite 96a)
for (const row of table.rows as Any[]) {
  for (const [typed, needed] of row.needed as Array<[number, number]>) {
    Deno.test(`needed table (edge): ${row.asked} asked, typed ${typed}`, () => {
      assertEquals(answersNeeded(typed || null, row.asked), needed)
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
        assertEquals(got, voters.length === 0 ? { decided: false, skipped: 'no_answers' } : answers >= needed ? { decided: true, optionId: 'a' } : { decided: false, skipped: 'not_enough_answers', answered: answers, needed })
      }
    })
  }
}
