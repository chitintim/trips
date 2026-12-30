/** Questions, options, answers and ranking, deciding, booking, suggestions, the plan and places. */
import { describe, expect, it } from 'vitest'
import { saveQuestion, putOnPlan, saveBooking } from '../../../../src/lib/queries/atomicSaves'
import { buildDecisionTodo, buildNewQuestion, buildPlanEvent, buildQuestionSettings } from '../../../../src/features/decisions/lib/payloads'
import { addTodoAndLink } from '../../../../src/features/decisions/lib/addTodo'
import { readQuestionMetadata, writeQuestionMetadata } from '../../../../src/features/decisions/lib/questionMetadata'
import { buildReopenUpdate } from '../../../../src/features/decisions/lib/resolveDecision'
import { buildPricing, emptyPricing } from '../../../../src/features/decisions/lib/optionPricingForm'
import { useDeleteQuestion } from '../../../../src/features/decisions/lib/useDeleteQuestion'
import { createTodo, useCreateAction } from '../../../../src/lib/queries/useActions'
import { executeAnswerPlan, useCreateOption, useCreateSection, useDeleteOption, useUpdateOption, useUpdateSection } from '../../../../src/lib/queries/usePlanning'
import { planAnswer, answerGate, type AnswerAction } from '../../../../src/features/decisions/lib/answerModel'
import { decideQuestionFallback, useDecideQuestion } from '../../../../src/lib/queries/useDecide'
import { markBookedFallback, unmarkBookedFallback, useDeleteBooking, useMarkBooked, useUnmarkBooked } from '../../../../src/lib/queries/useBookings'
import { useSuggestOption, useWithdrawSuggestion } from '../../../../src/lib/queries/useSuggestions'
import { addIdea, createHappening, createQuestionWithOptions } from '../../../../src/features/plan/lib/useAddToPlanSave'
import { emptyHappening, emptyQuestion } from '../../../../src/features/plan/lib/addFlow'
import { buildMilestoneEvent, buildStarterQuestion } from '../../../../src/features/plan/lib/planPayloads'
import { saveMyPlanItem } from '../../../../src/features/plan/lib/myPlanItems'
import { useCreateTimelineEvent, useDeleteTimelineEvent, useMaterializeMilestone, useUpdateTimelineEvent } from '../../../../src/lib/queries/useTimeline'
import { buildEventFields } from '../../../../src/features/timeline/lib/eventFields'
import { useCreatePlace, useUpdatePlace } from '../../../../src/lib/queries/usePlaces'
import { placeFromLink, placeFromName, placeFromSearch } from '../../../../src/features/places/lib/placeRows'
import { buildBookingColumns, buildBookingEvent, buildLinkedExpense } from '../../../../src/features/organizer/lib/bookingSave'
import { ADMIN, ANNA, BEN, ORG, OUTSIDER, iso, one, sb, seedTrip, uuid } from '../world'
import { mutate } from '../harness'
import { liveOf } from '../live'

const row = <T = Record<string, unknown>>(table: string, id: string) => one<{ r: T }>(`select to_jsonb(x) as r from public.${table} x where id = $1`, [id]).then((x) => x?.r)

const values = { title: 'Where to stay?', description: ' near the river ', decisionShape: 'vote' as const, hideOwnChoiceAnswers: false, votingMethod: 'single' as const, hideVotesUntilClose: true, voteDeadline: `${iso(20)}T18:00`, quorum: '2' }

export async function question(trip: string, over: Record<string, unknown> = {}, method: 'single' | 'approval' | 'ranked' = 'single', shape: 'vote' | 'personal' = 'vote') {
  sb.signIn(ORG)
  const v = { ...emptyQuestion('GBP'), title: `Q ${uuid().slice(0, 6)}`, optionsText: 'One\nTwo\nThree', method, shape, ...over }
  const { id } = await createQuestionWithOptions(trip, v, uuid(), 'Europe/London')
  return id
}

async function answer(trip: string, sectionId: string, userId: string, action: AnswerAction) {
  sb.signIn(userId)
  const live = await liveOf(trip, userId)
  const section = live.sections.find((s) => s.id === sectionId)!
  const gate = answerGate(section as never, { userId, tripFinished: false, out: false })
  const res = planAnswer({ section: section as never, userId, gate, votes: live.votes, passes: live.passes }, action)
  if (!res.ok) throw new Error(res.reason)
  await executeAnswerPlan(res.plan)
}

const options = (sectionId: string) => sb.admin<{ id: string; title: string }>(`select id, title from public.options where section_id = $1 order by order_index, title`, [sectionId])

describe('questions and answers', () => {
  it('creates and edits a question from the settings sheet (and refuses nothing), with options', async () => {
    const trip = await seedTrip()
    sb.signIn(ORG)
    const id = uuid()
    await saveQuestion({ clientId: id, section: buildNewQuestion(buildQuestionSettings(values, { metadata: null, writeDeadline: true, tripZone: 'Europe/London' }), trip) })
    const made = await row<{ updated_at: string; metadata: never }>('planning_sections', id)
    await saveQuestion({ clientId: id, section: buildQuestionSettings({ ...values, title: 'Where?', voteDeadline: '' }, { metadata: made.metadata, writeDeadline: true, tripZone: 'Europe/London' }), expectedUpdatedAt: made.updated_at })
    expect((await row('planning_sections', id)).title).toBe('Where?')
    const pricing = buildPricing({ ...emptyPricing('per_person'), price: '40', currency: 'EUR' } as never, null, null)
    const opt = await mutate(() => useCreateOption(trip), { section_id: id, title: 'Hostel', description: null, ...pricing } as never)
    await mutate(() => useUpdateOption(trip), { id: (opt as { id: string }).id, update: { title: 'Hostel 2', description: 'x', ...pricing } as never })
    await mutate(() => useUpdateSection(trip), { id, update: { metadata: { cost_scope: 'opt_in' } } })
    await mutate(() => useDeleteOption(trip), (opt as { id: string }).id)
    await mutate(() => useDeleteQuestion(trip), id)
    expect(await row('planning_sections', id)).toBeUndefined()
  })

  it('sets up starter questions and takes ideas from an organiser and a participant', async () => {
    const trip = await seedTrip()
    sb.signIn(ORG)
    await mutate(() => useCreateSection(trip), buildStarterQuestion({ title: 'Where?', section_type: 'accommodation' }, 0) as never)
    await addIdea(trip, { title: 'Surfing', link: 'https://example.invalid/surf' }, false, [])
    sb.signIn(ANNA)
    await addIdea(trip, { title: 'Kayaks', link: '' }, true)
  })

  it('answers every kind of question: pick, change, pass, clear, rank, own choice', async () => {
    const trip = await seedTrip()
    for (const method of ['single', 'approval', 'ranked'] as const) {
      const q = await question(trip, {}, method)
      const [a, b] = await options(q)
      await answer(trip, q, ANNA, { type: 'pick', optionId: a.id })
      await answer(trip, q, ANNA, { type: 'pick', optionId: b.id })
      await answer(trip, q, ANNA, { type: 'clear' })
      await answer(trip, q, ANNA, { type: 'pass' })
      await answer(trip, q, ANNA, { type: 'unpass' })
      await answer(trip, q, BEN, { type: 'pick', optionId: a.id })
    }
    const own = await question(trip, {}, 'single', 'personal')
    const [a] = await options(own)
    await answer(trip, own, ANNA, { type: 'save_own', items: [{ optionId: a.id, checked: true, variant: null, quantity: 2 }] })
    await answer(trip, own, ANNA, { type: 'save_own', items: [{ optionId: a.id, checked: true, variant: 'Large', quantity: 1 }] })
    await answer(trip, own, ANNA, { type: 'save_own', items: [{ optionId: a.id, checked: false, variant: null, quantity: 1 }] })
    await answer(trip, own, ANNA, { type: 'pass' })
  })

  it('suggests an option and takes it back', async () => {
    const trip = await seedTrip()
    const q = await question(trip)
    sb.signIn(ANNA)
    const made = await mutate(() => useSuggestOption(trip), { sectionId: q, title: 'Mine', link: 'https://example.invalid/x', note: 'nice' })
    await mutate(() => useWithdrawSuggestion(trip), made.option_id)
    await mutate(() => useSuggestOption(trip), { title: 'An idea', idea: true })
  })

  it('decides with a plan entry and a to-do, marks booked and unmarks, reopens, puts on the plan, adds the follow-up to-do', async () => {
    const trip = await seedTrip()
    const q = await question(trip)
    const [a, b] = await options(q)
    sb.signIn(ORG)
    await mutate(() => useDecideQuestion(trip), { sectionId: q, optionId: a.id, putOnPlan: { date: iso(41), start_time: '10:00', end_time: '11:00', all_day: false }, bookTodo: { title: 'Book it', assigned_to: ANNA, due_date: iso(30) } })
    await mutate(() => useMarkBooked(trip), { optionId: a.id, booking: { title: 'Room', vendor: 'Inn', amount: 120, currency: 'GBP', status: 'reserved', booking_date: iso(41), refundable: true } as never })
    await mutate(() => useUnmarkBooked(trip), { optionId: a.id })
    await mutate(() => useMarkBooked(trip), { optionId: a.id })
    await mutate(() => useUnmarkBooked(trip), { optionId: a.id, cancelBooking: false, reopenQuestion: true })
    await mutate(() => useDecideQuestion(trip), { sectionId: q, optionId: b.id })
    const meta = (await row<{ metadata: never }>('planning_sections', q)).metadata
    await putOnPlan({ optionId: b.id, clientId: uuid(), event: buildPlanEvent({ title: b.title, description: null, category: 'activity', placeId: null }, iso(42), '') })
    await mutate(() => useCreateAction(trip), buildDecisionTodo({ title: 'Pay deposit', userId: ORG, assignedTo: '', dueDate: iso(20), sectionTitle: 'Q', winnerTitle: 'Two' }))
    await mutate(() => useUpdateSection(trip), { id: q, update: buildReopenUpdate(meta) as never })
    const own = await question(trip, {}, 'single', 'personal')
    sb.signIn(ORG)
    await mutate(() => useDecideQuestion(trip), { sectionId: own })
    expect((await row<{ status: string }>('planning_sections', own)).status).toBe('completed')
  })

  it('deletes a decided question together with its open "Book:" to-do, and links a to-do added afterwards', async () => {
    const trip = await seedTrip()
    const q = await question(trip)
    const [a] = await options(q)
    sb.signIn(ORG)
    await mutate(() => useDecideQuestion(trip), { sectionId: q, optionId: a.id, bookTodo: {} })
    const out = await addTodoAndLink({
      createAction: () => createTodo(trip, buildDecisionTodo({ title: 'Deposit', userId: ORG, assignedTo: '', dueDate: iso(20), sectionTitle: 'Q', winnerTitle: 'One' })),
      readMetadata: () => readQuestionMetadata(q),
      writeMetadata: (m) => writeQuestionMetadata(q, m),
    })
    expect(out.linked).toBe(true)
    await mutate(() => useDeleteQuestion(trip), q)
    const other = await question(trip)
    const [b] = await options(other)
    sb.signIn(ORG)
    await mutate(() => useDecideQuestion(trip), { sectionId: other, optionId: b.id, bookTodo: {} })
    await mutate(() => useDeleteQuestion(trip), other)
    // the second question's "Book:" to-do went with it; the first one's link had moved to "Deposit", so its "Book:" to-do stays
    expect(await one(`select count(*)::int as n from public.trip_actions where trip_id = $1 and title like 'Book:%'`, [trip])).toEqual({ n: 1 })
  })

  it('takes back a vote whose save is still on its way (addressed by option)', async () => {
    const trip = await seedTrip()
    const q = await question(trip, {}, 'approval')
    const [a] = await options(q)
    await answer(trip, q, ANNA, { type: 'pick', optionId: a.id })
    const live = await liveOf(trip, ANNA)
    const section = live.sections.find((s) => s.id === q)!
    const votes = live.votes.map((v) => ({ ...v, id: `optimistic-${v.option_id}` }))
    const res = planAnswer({ section: section as never, userId: ANNA, gate: answerGate(section as never, { userId: ANNA, tripFinished: false, out: false }), votes, passes: live.passes }, { type: 'clear' })
    if (!res.ok) throw new Error(res.reason)
    await executeAnswerPlan(res.plan)
    expect(await one(`select count(*)::int as n from public.option_votes where user_id = $1 and option_id = $2`, [ANNA, a.id])).toEqual({ n: 0 })
  })

  it('walks the remaining branches of the stand-ins: undo after a failure, a second call, a reopened question, an unclaimed follow-up', async () => {
    const trip = await seedTrip()
    const q = await question(trip)
    const [a] = await options(q)
    const own = await question(trip, {}, 'single', 'personal')
    sb.signIn(ORG)
    await decideQuestionFallback(trip, ORG, { sectionId: own })
    // the question cannot be closed: the plan entry and the to-do this call made are removed again
    await sb.admin(`create function public.contract_refuse() returns trigger language plpgsql as $f$ begin raise exception 'refused' using errcode = 'P0001'; end $f$`)
    await sb.admin(`create trigger contract_refuse before update on public.planning_sections for each row execute function public.contract_refuse()`)
    try {
      await expect(decideQuestionFallback(trip, ORG, { sectionId: q, optionId: a.id, putOnPlan: { date: iso(41) }, bookTodo: {} })).rejects.toThrow()
    } finally {
      await sb.admin(`drop function public.contract_refuse() cascade`)
    }
    expect(await one(`select count(*)::int as n from public.trip_actions where trip_id = $1`, [trip])).toEqual({ n: 0 })
    sb.calls = sb.calls.filter((c) => !(c.name === 'planning_sections' && c.error?.code === 'P0001'))
    // decided with nothing extra, then asked again with a to-do
    await decideQuestionFallback(trip, ORG, { sectionId: q, optionId: a.id })
    // an older database refuses a fixed to-do with no date
    await sb.admin(`create function public.contract_old() returns trigger language plpgsql as $f$ begin if new.deadline_kind = 'fixed' and new.due_date is null then raise exception 'old' using errcode = '23514'; end if; return new; end $f$`)
    await sb.admin(`create trigger contract_old before insert on public.trip_actions for each row execute function public.contract_old()`)
    try {
      await decideQuestionFallback(trip, ORG, { sectionId: q, optionId: a.id, bookTodo: { assigned_to: null as never } })
    } finally {
      await sb.admin(`drop function public.contract_old() cascade`)
    }
    sb.calls = sb.calls.filter((c) => !(c.name === 'trip_actions' && c.error?.code === '23514'))
    // an "anyone" follow-up is marked done for whoever booked, then the question is reopened
    await sb.admin(`update public.trip_actions set assigned_to = null where trip_id = $1`, [trip])
    await markBookedFallback(ORG, { optionId: a.id })
    await unmarkBookedFallback(ORG, { optionId: a.id, reopenQuestion: true })
    expect((await row<{ status: string }>('planning_sections', q)).status).toBe('in_progress')
  })

  it('still works through the client-side stand-ins for deciding and booking (used only when the database functions are missing)', async () => {
    const trip = await seedTrip()
    const q = await question(trip)
    const [a] = await options(q)
    sb.signIn(ORG)
    await decideQuestionFallback(trip, ORG, { sectionId: q, optionId: a.id, putOnPlan: { date: iso(41) }, bookTodo: { assigned_to: ORG } })
    await markBookedFallback(ORG, { optionId: a.id, booking: { title: 'Room', amount: 10, currency: 'GBP', status: 'reserved' } as never })
    await markBookedFallback(ORG, { optionId: a.id, booking: { title: 'Room 2', status: 'paid' } as never })
    await unmarkBookedFallback(ORG, { optionId: a.id })
    expect(await one(`select count(*)::int as n from public.bookings where option_id = $1 and status = 'cancelled'`, [a.id])).toEqual({ n: 1 })
  })
})

describe('the plan, places and bookings', () => {
  it('adds a happening, edits and removes entries, materialises a milestone and keeps places', async () => {
    const trip = await seedTrip()
    sb.signIn(ORG)
    const made = await createHappening(trip, ORG, { ...emptyHappening(iso(41), 'GBP'), title: 'Dinner', hasTime: true, startTime: '19:00', endTime: '21:00', notes: 'n', costAmount: '20', attendeeIds: [ORG, ANNA] }, uuid())
    const fields = buildEventFields({ title: 'Supper', category: 'dining', eventDate: iso(42), allDay: false, startTime: '20:00', endTime: '', location: 'Here', placeId: null, description: '', participantIds: null, costAmount: '10', costCurrency: 'GBP', costBasis: 'each' } as never, null)
    await mutate(() => useUpdateTimelineEvent(trip), { id: made.id, update: fields })
    await mutate(() => useCreateTimelineEvent(trip), { ...fields, trip_id: trip, created_by: ORG })
    await mutate(() => useDeleteTimelineEvent(trip), made.id)
    await mutate(() => useMaterializeMilestone(trip), buildMilestoneEvent(trip, ORG, { title: 'Arrivals', kind: 'flight_day', date: iso(40), derivedKey: 'flight:1' }) as never)
    const place = await mutate(() => useCreatePlace(trip), placeFromSearch({ name: 'Bar', lat: 1, lng: 2, address: 'Street' }))
    await mutate(() => useUpdatePlace(trip), { id: (place as { id: string }).id, update: placeFromLink({ name: null, lat: 3, lng: 4 }, 'https://maps.example.invalid/x') })
    await mutate(() => useCreatePlace(trip), placeFromName('Somewhere'))
  })

  it("keeps a member's own plan entry", async () => {
    const trip = await seedTrip()
    sb.signIn(ANNA)
    const item = { title: 'Run', date: iso(41), startTime: '07:00:00', endTime: null, notes: 'x', placeId: null, location: null, category: 'activity' as const }
    const made = await saveMyPlanItem(trip, null, item)
    await saveMyPlanItem(trip, made.id, { ...item, title: 'Swim' })
    await saveMyPlanItem(trip, made.id, null)
  })

  it('tracks a booking with a plan entry and an expense, edits it, cancels it and removes both', async () => {
    const trip = await seedTrip()
    sb.signIn(ORG)
    const form = { title: 'Villa', vendor: 'Host', confirmationRef: 'AB1', amount: '400', currency: 'EUR', bookingDate: iso(40), endDate: iso(44), cancellationDeadline: `${iso(20)}T12:00`, refundable: true, status: 'reserved', notes: 'n', optionId: '', placeId: null }
    const clientId = uuid()
    const expenseId = uuid()
    const made = await saveBooking({
      clientId,
      booking: buildBookingColumns(form, { baseCurrency: 'GBP', tripZone: 'Europe/London', tripId: trip, editing: false, seedDeadline: '' }),
      event: buildBookingEvent(uuid(), form, 'The place'),
      expense: buildLinkedExpense({ id: expenseId, description: 'Villa', amount: 400, currency: 'EUR', date: iso(0), placeId: null, vendor: 'Host', paidBy: ORG, splitUserIds: [ORG, ANNA, BEN], fx: { fx_rate: 0.85, fx_rate_date: null, base_currency_amount: 340, rate_source: 'manual' } }),
    })
    expect(made).toMatchObject({ created: true, expense_id: expenseId })
    await saveBooking({
      clientId,
      booking: buildBookingColumns({ ...form, status: 'cancelled', endDate: '', cancellationDeadline: '' }, { baseCurrency: 'GBP', tripZone: 'Europe/London', editing: true, seedDeadline: form.cancellationDeadline, seedEndDate: form.endDate }),
      expectedUpdatedAt: made.updated_at,
      options: { remove_expense: true, remove_event: true },
    })
    expect((await row('bookings', clientId)).status).toBe('cancelled')
  })

  it('deletes a booking, also while balances are frozen: the expense stays unlinked, the plan entry stays and the file is queued', async () => {
    const trip = await seedTrip()
    sb.signIn(ORG)
    const form = { title: 'Twice by mistake', vendor: 'Host', confirmationRef: '', amount: '40', currency: 'GBP', bookingDate: iso(40), endDate: '', cancellationDeadline: '', refundable: false, status: 'reserved', notes: '', optionId: '', placeId: null }
    const clientId = uuid()
    const eventId = uuid()
    const expenseId = uuid()
    await saveBooking({
      clientId,
      booking: buildBookingColumns(form, { baseCurrency: 'GBP', tripZone: 'Europe/London', tripId: trip, editing: false, seedDeadline: '' }),
      event: buildBookingEvent(eventId, form, 'The place'),
      expense: buildLinkedExpense({ id: expenseId, description: 'Twice', amount: 40, currency: 'GBP', date: iso(0), placeId: null, vendor: null, paidBy: ORG, splitUserIds: [ORG, ANNA] }),
    })
    const path = `${ORG}/bookings/${uuid()}.pdf`
    await sb.admin(`insert into storage.objects (bucket_id, name, owner) values ('receipts', $1, $2)`, [path, ORG])
    await sb.admin(`update public.bookings set document_url = $1 where id = $2`, [path, clientId])
    await sb.admin(`update public.trips set settlement_snapshot = '{"balances":[]}'::jsonb where id = $1`, [trip])
    const direct = () => one<{ n: number }>(`select count(*)::int as n from public.client_direct_writes`)
    const before = await direct()

    // somebody who is not an organiser removes nothing
    sb.signIn(ANNA)
    await expect(mutate(() => useDeleteBooking(), clientId)).rejects.toThrow(/permission/i)
    sb.signIn(ORG)
    await mutate(() => useDeleteBooking(), clientId)

    expect(await one(`select count(*)::int as n from public.bookings where id = $1`, [clientId])).toEqual({ n: 0 })
    expect(await one(`select booking_id, amount::float as amount from public.expenses where id = $1`, [expenseId])).toEqual({ booking_id: null, amount: 40 })
    expect((await row('trip_timeline_events', eventId)).title).toBe('Twice by mistake')
    expect(await one(`select reason, done_at from public.storage_cleanup_queue where path = $1`, [path])).toEqual({ reason: 'booking_deleted', done_at: null })
    // the database unlinking the expense is not counted as the browser writing money
    expect(await direct()).toEqual(before)
  })

  it('the same people who can edit a booking can delete it: an organiser, a site admin, the maker of the trip; nobody else', async () => {
    const trip = await seedTrip([ANNA, BEN])
    // ORG made the trip. They book, then stop organising; ANNA organises.
    const made = async (title: string) => {
      sb.signIn(ORG)
      const id = uuid()
      await saveBooking({ clientId: id, booking: { trip_id: trip, title } })
      return id
    }
    const left = async (id: string) => (await one<{ n: number }>(`select count(*)::int as n from public.bookings where id = $1`, [id])).n
    const [first, second, third] = [await made('One'), await made('Two'), await made('Three')]
    // the database's role guard reads the signed-in person, so the change is made as the site admin
    await sb.admin(`select set_config('request.jwt.claims', $1, false), set_config('request.jwt.claim.sub', $2, false)`, [JSON.stringify({ sub: ADMIN, role: 'authenticated' }), ADMIN])
    await sb.admin(`update public.trip_participants set role = 'organizer' where trip_id = $1 and user_id = $2`, [trip, ANNA])
    await sb.admin(`update public.trip_participants set role = 'participant' where trip_id = $1 and user_id = $2`, [trip, ORG])
    await sb.admin(`select set_config('request.jwt.claims', '', false), set_config('request.jwt.claim.sub', '', false)`)
    for (const who of [BEN, OUTSIDER]) {
      sb.signIn(who)
      await expect(mutate(() => useDeleteBooking(), first)).rejects.toThrow(/permission/i)
    }
    expect(await left(first)).toBe(1)
    for (const [who, id] of [[ORG, first], [ADMIN, second], [ANNA, third]]) {
      sb.signIn(who)
      await mutate(() => useDeleteBooking(), id)
      expect(await left(id)).toBe(0)
    }
  })
})
