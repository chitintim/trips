/** To-dos, things to bring, notes. */
import { describe, expect, it } from 'vitest'
import { buildActionColumns, buildChecklistColumns, EMPTY_TODO_FORM } from '../../../../src/features/actions/lib/todoModel'
import { claimTodo, createTodo, useClaimAction, useCreateAction, useDeleteAction, useToggleActionDone, useUpdateAction } from '../../../../src/lib/queries/useActions'
import { claimChecklistItem, createChecklistItem, toggleChecklistItem, useClaimChecklistItem, useCreateChecklistItem, useDeleteChecklistItem, useToggleChecklistItem, useUpdateChecklistItem } from '../../../../src/lib/queries/useChecklists'
import { useCreateNote, useDeleteNote } from '../../../../src/lib/queries/useNotes'
import { buildNoteInput } from '../../../../src/features/notes/lib/noteInput'
import { useLogActivity } from '../../../../src/lib/queries/useActivityFeed'
import { ANNA, BEN, ORG, iso, one, sb, seedTrip, uuid } from '../world'
import { mutate } from '../harness'

describe('to-dos', () => {
  it.each(['everyone', 'person', 'anyone'] as const)('adds, edits, ticks and deletes a to-do for %s', async (mode) => {
    const trip = await seedTrip()
    sb.signIn(ANNA)
    const form = { ...EMPTY_TODO_FORM, title: 'Passports', notes: 'n', mode, personId: mode === 'person' ? ANNA : '', dueDate: iso(10) }
    const made = await mutate(() => useCreateAction(trip), { ...buildActionColumns(form), created_by: ANNA })
    await mutate(() => useUpdateAction(trip), { id: made.id, update: buildActionColumns({ ...form, title: 'Passport', beforeTrip: true, dueDate: '' }, made as never) })
    if (mode === 'anyone') {
      sb.signIn(BEN)
      await mutate(() => useClaimAction(trip), { id: made.id, userId: BEN, claim: true })
      await mutate(() => useToggleActionDone(trip), { actionId: made.id, isGroupAction: false, userId: BEN, done: true, anyone: true })
      await mutate(() => useToggleActionDone(trip), { actionId: made.id, isGroupAction: false, userId: BEN, done: false, anyone: true })
      await mutate(() => useClaimAction(trip), { id: made.id, userId: BEN, claim: false })
    } else {
      const who = mode === 'person' ? ANNA : BEN
      sb.signIn(who)
      await mutate(() => useToggleActionDone(trip), { actionId: made.id, isGroupAction: mode === 'everyone', userId: who, done: true })
      await mutate(() => useToggleActionDone(trip), { actionId: made.id, isGroupAction: mode === 'everyone', userId: who, done: false })
    }
    expect(await one(`select title, deadline_kind from public.trip_actions where id = $1`, [made.id])).toEqual({ title: 'Passport', deadline_kind: 'before_trip' })
    sb.signIn(ANNA)
    await mutate(() => useDeleteAction(trip), made.id)
  })

  it('adds, claims, ticks, edits and deletes something to bring', async () => {
    const trip = await seedTrip()
    sb.signIn(ANNA)
    const cols = buildChecklistColumns({ ...EMPTY_TODO_FORM, title: 'Speaker', bring: true, mode: 'anyone' })
    await mutate(() => useCreateChecklistItem(trip), { ...cols, created_by: ANNA })
    const { id } = await one<{ id: string }>(`select id from public.trip_checklists where trip_id = $1`, [trip])
    await mutate(() => useUpdateChecklistItem(trip), { id, update: { ...cols, title: 'Big speaker' } })
    sb.signIn(BEN)
    await mutate(() => useClaimChecklistItem(trip), { id, userId: BEN, claim: true })
    await mutate(() => useToggleChecklistItem(trip), { id, done: true, doneBy: BEN })
    await mutate(() => useToggleChecklistItem(trip), { id, done: false, doneBy: BEN })
    await mutate(() => useClaimChecklistItem(trip), { id, userId: BEN, claim: false })
    expect(await one(`select title, done, assigned_to from public.trip_checklists where id = $1`, [id])).toEqual({ title: 'Big speaker', done: false, assigned_to: null })
    sb.signIn(ORG)
    await mutate(() => useDeleteChecklistItem(trip), id)
  })

  it('adds something to bring with the id the form made, so the new row can be opened', async () => {
    const trip = await seedTrip()
    sb.signIn(ANNA)
    const id = uuid()
    const cols = buildChecklistColumns({ ...EMPTY_TODO_FORM, title: 'Charger', bring: true, mode: 'anyone' })
    await mutate(() => useCreateChecklistItem(trip), { ...cols, id, created_by: ANNA })
    expect(await one(`select title from public.trip_checklists where id = $1`, [id])).toEqual({ title: 'Charger' })
  })

  it('claims, gives back and ticks through the client-side stand-ins (used only while claim_todo is missing)', async () => {
    const trip = await seedTrip()
    sb.signIn(ORG)
    const todo = await createTodo(trip, { ...buildActionColumns({ ...EMPTY_TODO_FORM, title: 'T', mode: 'anyone', beforeTrip: true }), created_by: ORG })
    await createChecklistItem(trip, { title: 'B', created_by: ORG })
    const item = await one<{ id: string }>(`select id from public.trip_checklists where trip_id = $1`, [trip])
    sb.hidden.add('claim_todo')
    try {
      await claimTodo({ id: todo.id, userId: ORG, claim: true })
      await claimTodo({ id: todo.id, userId: ORG, claim: false })
      await claimChecklistItem({ id: item.id, userId: ORG, claim: true })
      await toggleChecklistItem({ id: item.id, done: true, doneBy: ORG })
      await claimChecklistItem({ id: item.id, userId: ORG, claim: false })
    } finally {
      sb.hidden.clear()
    }
    expect(await one(`select assigned_to, done from public.trip_checklists where id = $1`, [item.id])).toEqual({ assigned_to: null, done: false })
    sb.calls = sb.calls.filter((c) => !(c.name === 'claim_todo' && c.error?.code === 'PGRST202'))
  })

  it('posts and deletes notes and writes activity', async () => {
    const trip = await seedTrip()
    for (const [who, noteType] of [[ORG, 'announcement'], [ANNA, 'note'], [ANNA, 'question']] as const) {
      sb.signIn(who)
      await mutate(() => useCreateNote(trip), buildNoteInput(who, { noteType, content: ' hello ' }))
    }
    const { id } = await one<{ id: string }>(`select id from public.trip_notes where trip_id = $1 and user_id = $2 limit 1`, [trip, ANNA])
    await mutate(() => useDeleteNote(trip), id)
    await mutate(() => useLogActivity(trip), { actor: ANNA, verb: 'checklist_added', entity: { type: 'checklist_item', label: 'x' } })
    expect(sb.failures).toEqual([])
  })
})
