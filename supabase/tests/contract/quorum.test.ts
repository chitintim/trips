/**
 * ONE DEFINITION of who is asked a question, held together on made-up trips: the app's own "N of M answered" (countedPeople, the question card) against the
 * database's question_person_asked and auto_decide_question (20261230130000). Nothing here states an expected number by hand: the two sides are compared.
 */
import { beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('../../../src/lib/supabase', async () => {
  const { clientProxy } = await import('./world')
  return { supabase: clientProxy }
})

import { countedPeople, type HoldTrip } from '../../../src/lib/todos/counted'
import { buildQuestionCardModel } from '../../../src/features/decisions/lib/questionCardModel'
import { buildAnswerControlModel } from '../../../src/features/decisions/lib/answerModel'
import { answerVotes } from '../../../src/features/decisions/lib/autoDecide'
import { autoDecidePass } from '../../functions/auto-chase/runAutoDecide.ts'
import { resolveTieInfo } from '../../../src/features/decisions/lib/closeDecision'
import { tallyVotes } from '../../../src/features/decisions/lib/voting'
import { questionAnswerState, indexAnswers, type AnswerSection } from '../../../src/lib/answers/answers'
import { ANNA, BEN, CAT, ORG, U, buildWorld, iso, sb, seedTrip, uuid } from './world'

beforeAll(buildWorld)

// a seeded generator, so a failure can be run again
let seed = 20261230
const rnd = (n: number) => {
  seed = (seed * 48271) % 2147483647
  return seed % n
}
const pick = <T>(list: readonly T[]) => list[rnd(list.length)]

const STATUSES = ['pending', 'pending', 'pending', 'confirmed', 'confirmed', 'interested', 'conditional', 'waitlist', 'declined', 'cancelled'] as const
// start / end as days from today: far off, about today (where the trip's own time zone matters), under way, over
const DATES = [[40, 44], [1, 4], [0, 3], [-1, 3], [-8, -5]] as const
const ZONES = [null, 'Europe/London', 'Pacific/Kiritimati', 'Pacific/Pago_Pago'] as const
const STAGES = ['gathering_interest', 'booking_details', 'booked_awaiting_departure', 'trip_ongoing'] as const

interface Person { user_id: string; active: boolean; confirmation_status: string }

async function makeTrip(i: number) {
  const id = uuid()
  const [start, end] = DATES[i % DATES.length]
  const trip = {
    status: pick(STAGES),
    start_date: iso(start),
    end_date: iso(end),
    time_zone: pick(ZONES),
    confirmation_enabled: rnd(4) > 0,
    confirmation_deadline: pick([null, `${iso(-3)}T00:00:00Z`, `${iso(30)}T00:00:00Z`]),
    capacity_limit: pick([null, 1, 20]),
  }
  await sb.admin(`insert into public.trips(id, name, location, created_by, start_date, end_date) values ($1, 'Made-up trip', 'Porto', $2, $3, $4)`, [id, ORG, trip.start_date, trip.end_date])
  await sb.admin(`update public.trips set status = $2, time_zone = $3, confirmation_enabled = $4, confirmation_deadline = $5, capacity_limit = $6 where id = $1`, [
    id, trip.status, trip.time_zone, trip.confirmation_enabled, trip.confirmation_deadline, trip.capacity_limit,
  ])
  const size = 1 + rnd(9)
  for (let n = 0; n < size; n++) {
    const user = n === 0 ? ORG : U(201 + n)
    await sb.admin(`insert into public.trip_participants(trip_id, user_id, role) values ($1, $2, $3) on conflict (trip_id, user_id) do nothing`, [id, user, n === 0 ? 'organizer' : 'participant'])
    await sb.admin(`update public.trip_participants set confirmation_status = $3, active = $4 where trip_id = $1 and user_id = $2`, [id, user, pick(STATUSES), n === 0 || rnd(8) > 0])
  }
  // what the app would read back
  const participants = await sb.admin<Person>(`select user_id, active, confirmation_status::text from public.trip_participants where trip_id = $1`, [id])
  return { id, trip, participants }
}

describe('who is asked: the app and the database agree', () => {
  it('person by person, over made-up trips of every reply state, stage and time zone', async () => {
    let held = 0
    for (let i = 0; i < 80; i++) {
      const { id, trip, participants } = await makeTrip(i)
      const app = countedPeople('question', trip as HoldTrip, participants).map((p) => p.user_id).sort()
      const db = (await sb.admin<{ user_id: string }>(`select user_id from public.trip_participants where trip_id = $1 and public.question_person_asked($1, user_id)`, [id])).map((r) => r.user_id).sort()
      expect(db, JSON.stringify({ trip, participants })).toEqual(app)
      held += participants.filter((p) => p.active && !['declined', 'cancelled'].includes(p.confirmation_status) && !app.includes(p.user_id)).length
    }
    // the made-up trips do reach the case the rule is about
    expect(held).toBeGreaterThan(10)
  }, 120_000)

  it("the card's sentence and \"N of M answered\" against the daily job, over made-up questions", async () => {
    const seen = { decided: 0, short: 0 }
    for (let i = 0; i < 80; i++) {
      const { id, trip, participants } = await makeTrip(i)
      // the card's sentence needs an open trip and an answer-by time ahead; the job then gets the same question with that time passed
      const section = uuid()
      const quorum = pick([null, null, null, 1, 2, 6])
      const options = [uuid(), uuid()]
      await sb.admin(`insert into public.planning_sections(id, trip_id, section_type, title, voting_method, quorum) values ($1, $2, 'accommodation', 'Where to stay', 'single', $3)`, [section, id, quorum])
      for (const [k, o] of options.entries()) await sb.admin(`insert into public.options(id, section_id, title, order_index) values ($1, $2, $3, $4)`, [o, section, `Place ${k}`, k])
      const votes: Array<{ id: string; option_id: string; user_id: string; rank: null }> = []
      const passes: Array<{ section_id: string; user_id: string; kind: 'no_preference' }> = []
      for (const p of participants) {
        const answer = pick(['vote', 'vote', 'pass', 'none'] as const)
        if (answer === 'vote') {
          // everybody picks the first place: a clear leader, so only the number needed can stop the job
          await sb.admin(`insert into public.option_votes(option_id, user_id) values ($1, $2)`, [options[0], p.user_id])
          votes.push({ id: uuid(), option_id: options[0], user_id: p.user_id, rank: null })
        } else if (answer === 'pass') {
          await sb.admin(`insert into public.question_passes(section_id, user_id, kind) values ($1, $2, 'no_preference')`, [section, p.user_id])
          passes.push({ section_id: section, user_id: p.user_id, kind: 'no_preference' })
        }
      }
      const deadline = new Date(Date.now() + 86_400_000).toISOString()
      const card = buildQuestionCardModel({
        section: { id: section, title: 'Where to stay', status: 'in_progress', metadata: null, voting_method: 'single', vote_deadline: deadline, quorum, options: options.map((o, k) => ({ id: o, title: `Place ${k}`, status: 'available', order_index: k, created_at: '2026-01-01T00:00:00Z', metadata: null })) } as never,
        userId: ORG,
        votes,
        passes,
        participants,
        trip: { ...trip, status: 'booking_details', start_date: trip.start_date, end_date: trip.end_date, chase_settings: { enabled: true, auto_decide: true } },
      })
      // the job reads the trip as stored; the card above was given an open stage, so give the job the same
      await sb.admin(`update public.trips set status = 'booking_details', chase_settings = '{"enabled": true, "auto_decide": true}' where id = $1`, [id])
      await sb.admin(`update public.planning_sections set vote_deadline = now() where id = $1`, [section])
      if (!card.autoDecideNote) continue // the trip's dates are over: no sentence, nothing to compare
      const job = (await sb.admin<{ j: { decided: boolean; skipped?: string; answers?: number; answered?: number; needed?: number } }>(`select public.auto_decide_question($1) j`, [section]))[0].j
      const why = JSON.stringify({ trip, participants, quorum, votes: votes.map((v) => v.user_id), passes: passes.map((p) => p.user_id), job, note: card.autoDecideNote })
      const said = /at least (\d+) /.exec(card.autoDecideNote)
      const needed = Number(said![1])
      if (job.decided) {
        seen.decided++
        expect(job.answers, why).toBe(card.counts.answered)
        expect(card.counts.answered, why).toBeGreaterThanOrEqual(needed)
      } else if (job.skipped === 'not_enough_answers') {
        seen.short++
        expect([job.answered, job.needed], why).toEqual([card.counts.answered, needed])
      } else {
        // no vote from anybody still in the trip
        expect(job.skipped, why).toBe('no_answers')
      }
    }
    expect(seen.decided).toBeGreaterThan(5)
    expect(seen.short).toBeGreaterThan(5)
  }, 120_000)

  // Every tally in the app reads answerVotes (src/features/decisions/lib/everyTally.test.ts); this holds answerVotes to the database's tally on made-up questions.
  it("answers per option: the app's one definition against question_answer_tally, over made-up questions", async () => {
    let picked = 0
    for (let i = 0; i < 60; i++) {
      const trip = await seedTrip([ANNA, BEN, CAT])
      const section = uuid()
      const ids = [uuid(), uuid(), uuid()]
      const status = ['available', 'available', pick(['available', 'cancelled'])]
      await sb.admin(`insert into public.planning_sections(id, trip_id, section_type, title, voting_method) values ($1, $2, 'accommodation', 'Where to stay', 'approval')`, [section, trip])
      for (const [k, o] of ids.entries()) await sb.admin(`insert into public.options(id, section_id, title, status, order_index) values ($1, $2, $3, $4, $5)`, [o, section, `Place ${k}`, status[k], k])
      const votes: Array<{ id: string; option_id: string; user_id: string; rank: null }> = []
      const picks: Array<{ option: string; user: string }> = []
      for (const user of [ORG, ANNA, BEN, CAT]) {
        if (rnd(5) === 0) await sb.admin(`update public.trip_participants set confirmation_status = 'declined' where trip_id = $1 and user_id = $2`, [trip, user])
        for (const o of ids) {
          const answer = rnd(5)
          if (answer === 0 || answer === 2) {
            await sb.admin(`insert into public.option_votes(option_id, user_id) values ($1, $2)`, [o, user])
            votes.push({ id: uuid(), option_id: o, user_id: user, rank: null })
          }
          if (answer === 1 || answer === 2) {
            await sb.admin(`insert into public.selections(option_id, user_id) values ($1, $2)`, [o, user])
            picks.push({ option: o, user })
          }
        }
      }
      const participants = await sb.admin<Person>(`select user_id, active, confirmation_status::text from public.trip_participants where trip_id = $1`, [trip])
      const q = { voting_method: 'approval', metadata: null, options: ids.map((id, k) => ({ id, status: status[k], selections: picks.filter((p) => p.option === id).map((p) => ({ user_id: p.user })) })) }
      const app = answerVotes(q, votes, participants)
      const db = await sb.admin<{ opt_id: string; score: number }>(`select opt_id, score from public.question_answer_tally($1)`, [section])
      expect(Object.fromEntries(db.filter((r) => Number(r.score) > 0).map((r) => [r.opt_id, Number(r.score)]))).toEqual(
        Object.fromEntries(ids.map((id) => [id, app.filter((v) => v.option_id === id).length] as const).filter(([, n]) => n > 0))
      )
      picked += app.length - app.filter((v) => votes.includes(v as never)).length
    }
    expect(picked).toBeGreaterThan(20)
  }, 120_000)

  // The seven cases where a vote meets an old pick, or a question is closed: the database's tally and the app's, side by side and as they should be.
  // [who, option]: option 0 is A, 1 is B, 2 is a third one that is cancelled.
  type Given = Array<[string, number]>
  it.each<[string, string, string, Given, Given, number[]]>([
    ['one choice: the vote for B counts, the old pick on A does not', 'single', 'in_progress', [[ORG, 1]], [[ORG, 0]], [0, 1]],
    ['one choice: and somebody with "No preference" adds nothing', 'single', 'in_progress', [[ORG, 1]], [[ORG, 0]], [0, 1]],
    ['one choice: and somebody else voting A makes it level', 'single', 'in_progress', [[ORG, 1], [ANNA, 0]], [[ORG, 0]], [1, 1]],
    ['multiple choice: the vote and the old pick both count', 'approval', 'in_progress', [[ORG, 1]], [[ORG, 0]], [1, 1]],
    ['one choice: a vote only on a cancelled option sets no pick aside', 'single', 'in_progress', [[ORG, 2]], [[ORG, 0]], [1, 0]],
    ['one choice: two old picks and no vote both count', 'single', 'in_progress', [], [[ORG, 0], [ORG, 1]], [1, 1]],
    ['a completed question counts votes only', 'approval', 'completed', [[ORG, 1]], [[ORG, 0]], [0, 1]],
  ])('%s', async (_name, method, state, votes, picks, expected) => {
    const trip = await seedTrip([ANNA])
    const section = uuid()
    const ids = [uuid(), uuid(), uuid()]
    const status = ['available', 'available', 'cancelled']
    await sb.admin(`insert into public.planning_sections(id, trip_id, section_type, title, voting_method) values ($1, $2, 'accommodation', 'Where to stay', $3)`, [section, trip, method])
    for (const [k, o] of ids.entries()) await sb.admin(`insert into public.options(id, section_id, title, status, order_index) values ($1, $2, $3, $4, $5)`, [o, section, `Place ${k}`, status[k], k])
    for (const [u, k] of votes) await sb.admin(`insert into public.option_votes(option_id, user_id) values ($1, $2)`, [ids[k], u])
    for (const [u, k] of picks) await sb.admin(`insert into public.selections(option_id, user_id) values ($1, $2)`, [ids[k], u])
    await sb.admin(`update public.planning_sections set status = $2 where id = $1`, [section, state])
    const participants = await sb.admin<Person>(`select user_id, active, confirmation_status::text from public.trip_participants where trip_id = $1`, [trip])
    const q = { status: state, voting_method: method, metadata: null, options: ids.map((id, k) => ({ id, status: status[k], selections: picks.filter(([, o]) => o === k).map(([u]) => ({ user_id: u })) })) }
    const app = answerVotes(q, votes.map(([u, k]) => ({ option_id: ids[k], user_id: u })), participants)
    const db = await sb.admin<{ opt_id: string; score: number }>(`select opt_id, score from public.question_answer_tally($1)`, [section])
    const live = ids.slice(0, 2)
    expect(live.map((id) => app.filter((v) => v.option_id === id).length), 'the app').toEqual(expected)
    expect(live.map((id) => Number(db.find((r) => r.opt_id === id)?.score ?? 0)), 'the database').toEqual(expected)
  })

  // The two cases where "an answer" used to differ: something left on a cancelled option, and an old-style selection on a group choice.
  interface Made { votes: Array<[string, number]>; picks: Array<[string, number]> }
  async function madeQuestion({ votes, picks }: Made) {
    const trip = await seedTrip([ANNA, BEN, CAT])
    await sb.admin(`update public.trips set chase_settings = '{"enabled": true, "auto_decide": true}' where id = $1`, [trip])
    const section = uuid()
    const ids = [uuid(), uuid(), uuid()]
    const status = ['available', 'available', 'cancelled']
    await sb.admin(`insert into public.planning_sections(id, trip_id, section_type, title, voting_method) values ($1, $2, 'accommodation', 'Where to stay', 'single')`, [section, trip])
    for (const [k, o] of ids.entries()) await sb.admin(`insert into public.options(id, section_id, title, status, order_index) values ($1, $2, $3, $4, $5)`, [o, section, `Place ${k}`, status[k], k])
    for (const [u, k] of votes) await sb.admin(`insert into public.option_votes(option_id, user_id) values ($1, $2)`, [ids[k], u])
    for (const [u, k] of picks) await sb.admin(`insert into public.selections(option_id, user_id) values ($1, $2)`, [ids[k], u])
    const participants = await sb.admin<Person>(`select user_id, active, confirmation_status::text from public.trip_participants where trip_id = $1`, [trip])
    const options = ids.map((id, k) => ({ id, title: `Place ${k}`, status: status[k], order_index: k, created_at: '2026-01-01T00:00:00Z', metadata: null, selections: picks.filter(([, o]) => o === k).map(([u]) => ({ id: uuid(), user_id: u, metadata: null })) }))
    const deadline = new Date(Date.now() + 86_400_000).toISOString()
    const q = { id: section, title: 'Where to stay', status: 'in_progress', metadata: null, voting_method: 'single', vote_deadline: deadline, hide_votes_until_close: false, options }
    const cardVotes = votes.map(([u, k]) => ({ id: uuid(), option_id: ids[k], user_id: u, rank: null }))
    const card = buildQuestionCardModel({ section: q as never, userId: ORG, votes: cardVotes, passes: [], participants, trip: { status: 'booking_details', start_date: iso(40), end_date: iso(44), chase_settings: { enabled: true, auto_decide: true } } })
    const control = buildAnswerControlModel({ section: q as never, viewer: { userId: ORG, tripFinished: false }, votes: cardVotes, passes: [], participants })
    // the dashboard badge, for each person, against the app's "needs your answer"
    const index = indexAnswers([q as unknown as AnswerSection], { votes: cardVotes, passes: [] })
    for (const user of [ORG, ANNA, BEN, CAT]) {
      sb.signIn(user)
      const rows = (await sb.rpc('my_dashboard', {})).data as Array<{ trip: { id: string }; attention_items: Array<{ kind: string; n: number }> }>
      sb.reset()
      const badge = rows.find((r) => r.trip.id === trip)!.attention_items.find((i) => i.kind === 'questions')?.n ?? 0
      expect(badge, `badge for ${user}`).toBe(questionAnswerState(q as unknown as AnswerSection, user, { index, tripFinished: false }) === 'needs_answer' ? 1 : 0)
    }
    // the Decide sheet's standing and its tie, against the database's tally and the "tied" flag decide_question records
    const standing = answerVotes(q as never, cardVotes, participants)
    const dbTally = await sb.admin<{ opt_id: string; score: number }>(`select opt_id, score from public.question_answer_tally($1)`, [section])
    const appTally = tallyVotes(ids.slice(0, 2), standing as never, 'single')
    expect(Object.fromEntries(dbTally.map((r) => [r.opt_id, r.score]))).toEqual(Object.fromEntries(appTally.map((t) => [t.optionId, t.score])))
    const tie = resolveTieInfo(q as never, standing as never)
    await sb.admin(`begin`)
    await sb.admin(`select set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true), set_config('request.jwt.claim.role', 'authenticated', true)`, [JSON.stringify({ sub: ORG, role: 'authenticated' }), ORG])
    const decided = (await sb.admin<{ j: { tied: boolean } }>(`select public.decide_question($1, $2) j`, [section, ids[0]]))[0].j
    await sb.admin(`rollback`)
    expect(decided.tied).toBe(tie.tied)
    await sb.admin(`update public.planning_sections set vote_deadline = now() where id = $1`, [section])
    const job = (await sb.admin<{ j: { decided: boolean; tied?: boolean; skipped?: string; option_id?: string; answers?: number; answered?: number; needed?: number } }>(`select public.auto_decide_question($1) j`, [section]))[0].j
    return { card, control, job, ids }
  }

  it('a vote or selection left on a cancelled option is an answer on neither side', async () => {
    const { card, job } = await madeQuestion({ votes: [[ORG, 0], [ANNA, 2]], picks: [[BEN, 2]] })
    expect(card.counts.label).toBe('1 of 4 answered')
    expect([job.skipped, job.answered, job.needed]).toEqual(['not_enough_answers', card.counts.answered, 2])
  })

  it('an old-style selection is an answer on both sides, and the job decides the option the card shows as leading', async () => {
    const { card, control, job, ids } = await madeQuestion({ votes: [[ORG, 0]], picks: [[ANNA, 0]] })
    expect(card.counts.label).toBe('2 of 4 answered')
    expect(control.results.leaderLabel).toBe('Leading: Place 0 (2)')
    expect([job.decided, job.option_id, job.answers]).toEqual([true, ids[0], card.counts.answered])
  })

  it('a selection level with the votes: the sheet and decide_question both say tied, and the job leaves it', async () => {
    const { job } = await madeQuestion({ votes: [[ORG, 0]], picks: [[ANNA, 1]] })
    expect([job.decided, job.tied]).toEqual([false, true])
  })

  it('selections that overtake the votes: the card leads with them and the job does not decide for the votes', async () => {
    const { control, job, ids } = await madeQuestion({ votes: [[ORG, 0]], picks: [[ANNA, 1], [BEN, 1]] })
    expect(control.results.leaderLabel).toBe('Leading: Place 1 (2)')
    expect([job.decided, job.option_id]).toEqual([true, ids[1]])
  })
})

// The scheduled job's own pass (auto-chase) over a question whose answer-by time has just passed: each person answers as themselves first.
describe('one person asked: the question waits; two who both answered: it decides (review 186)', () => {
  /** The job's client: it reads as ORG and calls the database function as the service role, as the deployed job does. */
  const job = {
    from: (table: string) => sb.from(table),
    rpc: async (_fn: string, args: Record<string, unknown>) => {
      await sb.admin(`begin`)
      try {
        await sb.admin(`select set_config('request.jwt.claims', '{"role":"service_role"}', true), set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claim.role', 'service_role', true)`)
        await sb.admin(`set local role service_role`)
        const data = (await sb.admin<{ j: unknown }>(`select public.auto_decide_question($1) j`, [args.p_section_id]))[0].j
        await sb.admin(`commit`)
        return { data, error: null }
      } catch (e) {
        await sb.admin(`rollback`)
        return { data: null, error: { message: String(e) } }
      }
    },
  }

  it.each([
    { people: [] as string[], status: 'not_started', decided: 0 },
    { people: [ANNA], status: 'completed', decided: 1 },
  ])('$decided decided with $people.length other people', async ({ people, status, decided }) => {
    const trip = await seedTrip(people)
    await sb.admin(`update public.trips set chase_settings = '{"enabled": true, "auto_decide": true}' where id = $1`, [trip])
    const [section, option] = [uuid(), uuid()]
    await sb.admin(`insert into public.planning_sections(id, trip_id, section_type, title, voting_method, vote_deadline) values ($1, $2, 'accommodation', 'Where to stay', 'single', now() + interval '1 day')`, [section, trip])
    await sb.admin(`insert into public.options(id, section_id, title) values ($1, $2, 'The villa')`, [option, section])
    for (const user of [ORG, ...people]) {
      sb.signIn(user)
      const saved = await sb.from('option_votes').insert({ option_id: option, user_id: user })
      sb.signIn(null)
      expect(saved.error).toBeNull()
    }
    // now(), not earlier: a time before the migration was applied to this database would keep the older rule
    await sb.admin(`update public.planning_sections set vote_deadline = now() where id = $1`, [section])
    const [row] = await sb.admin<{ id: string; status: string; end_date: string; chase_settings: unknown; time_zone: string | null }>(`select id, status::text, end_date::text, chase_settings, time_zone from public.trips where id = $1`, [trip])
    sb.signIn(ORG)
    const report = await autoDecidePass(job as never, new Date(Date.now() + 1000), [row as never])
    sb.signIn(null)
    expect([report.candidates, report.decided, report.errors]).toEqual([1, decided, 0])
    expect((await sb.admin<{ s: string }>(`select status::text s from public.planning_sections where id = $1`, [section]))[0].s).toBe(status)
  })
})
