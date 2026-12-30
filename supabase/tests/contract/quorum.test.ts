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
import { ORG, U, buildWorld, iso, sb, uuid } from './world'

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
      const said = /at least (\d+) /.exec(card.autoDecideNote) ?? /it needs (\d+) /.exec(card.autoDecideNote)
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
})
