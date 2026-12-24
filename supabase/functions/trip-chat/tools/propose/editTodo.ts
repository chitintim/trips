/**
 * propose_edit_todo: change the title or due date of one of MY to-dos (I made it, or it is assigned to me), when the to-dos
 * screen would let me edit it (its creator or an organiser). Done / not done is propose_tick_todo. Executor: updateTodo /
 * updateChecklistItem with the columns the edit form builds.
 */
import { modelDates } from '../../../_shared/tripDates.ts'
import { z } from 'npm:zod@3'
import { loadData } from '../read/shared.ts'
import { refuse, type ToolCtx, type ToolModule, type ToolResult } from '../types.ts'
import type { EditTodoBasis, EditTodoParams, EditTodoPreview } from './cards.ts'
import { TODO_TITLE_MAX } from './addTodo.ts'
import { baseBasis, dayLabel, FINISHED_MESSAGE, gate, isRealDate, line, onRoster, originsFor, parseInput, storeProposal, tripState, uuid } from './common.ts'

const Input = z
  .object({
    todo_ref: z.object({ source: z.enum(['action', 'checklist']), id: uuid }).strict(),
    title: line(TODO_TITLE_MAX).nullable(),
    due: z.enum(['keep', 'date', 'before_trip', 'none']),
    due_date: z.string().nullable(),
  })
  .strict()

export const editTodoSchema = {
  type: 'object',
  properties: {
    todo_ref: {
      type: 'object',
      properties: { source: { type: 'string', enum: ['action', 'checklist'] }, id: { type: 'string', format: 'uuid' } },
      required: ['source', 'id'],
      additionalProperties: false,
    },
    title: { type: ['string', 'null'], description: 'The new title, or null to keep it.' },
    due: { type: 'string', enum: ['keep', 'date', 'before_trip', 'none'], description: '"keep" leaves the due date; "none" removes it.' },
    due_date: { type: ['string', 'null'], format: 'date', description: 'YYYY-MM-DD, only with due="date".' },
  },
  required: ['todo_ref', 'title', 'due', 'due_date'],
  additionalProperties: false,
}

async function run(raw: unknown, ctx: ToolCtx): Promise<ToolResult> {
  const blocked = gate(ctx, 'group')
  if (blocked) return blocked
  const parsed = parseInput(Input, raw)
  if (!parsed.ok) return parsed.result
  const v = parsed.data
  const state = await tripState(ctx)
  if (state.finished) return refuse(FINISHED_MESSAGE)
  const data = await loadData(ctx)
  if (!data) return refuse('I could not read the to-dos just now. Try again in a moment.')
  const { source, id } = v.todo_ref
  type Row = { id: string; title: string; assigned_to: string | null; created_by?: string | null; deadline_kind?: string | null; due_date?: string | null }
  const row = (source === 'action' ? data.actions : data.checklists).find((x) => x.id === id) as unknown as Row | undefined
  if (!row) return refuse('That to-do was not found on this trip.')
  const open = `Offer open_screen with target "${source === 'checklist' ? 'bring' : 'todo'}" and id "${id}".`
  if (row.created_by !== ctx.userId && row.assigned_to !== ctx.userId) return refuse(`That is not one of your to-dos. ${open}`)
  if (row.created_by !== ctx.userId && !ctx.me.canManageTrip) return refuse(`Only the person who added that to-do, or an organiser, can edit it. ${open}`)
  if (source === 'checklist' && v.due !== 'keep') return refuse('Things to bring have no due date. Only the title can change.')
  if (v.due !== 'date' && v.due_date) return refuse('due_date is only for due="date".')
  if (v.due === 'date') {
    if (!v.due_date || !isRealDate(v.due_date)) return refuse('due="date" needs due_date as a real YYYY-MM-DD date.')
    if (v.due_date < ctx.today) return refuse(`That date (${v.due_date}) has already passed. Today is ${ctx.today}.`)
  }
  const dates = modelDates(ctx.trip)
  if (v.due === 'before_trip' && dates && dates.start < ctx.today) return refuse('The trip has already started, so "before the trip" has passed. Pick a date.')

  const beforeTrip = row.deadline_kind === 'before_trip'
  const dueDate = beforeTrip ? null : row.due_date?.slice(0, 10) ?? null
  const sameDue = v.due === 'keep' || (v.due === 'before_trip' && beforeTrip) || (v.due === 'none' && !beforeTrip && !dueDate) || (v.due === 'date' && !beforeTrip && v.due_date === dueDate)
  const title = v.title && v.title !== row.title ? v.title : null
  if (!title && sameDue) return refuse('That to-do is already like that, so there is nothing to change.')

  const label = (kind: EditTodoParams['due'], date: string | null) =>
    kind === 'before_trip' ? (dates ? `Before the trip (${dayLabel(dates.start, ctx.today)})` : 'Before the trip') : date ? dayLabel(date, ctx.today) : 'No date'
  const params: EditTodoParams = { source, id, title, due: sameDue ? 'keep' : v.due, due_date: !sameDue && v.due === 'date' ? v.due_date : null }
  // Who wrote the quoted text, from the trip's own rows: the to-do being changed, and a new title copied from somewhere.
  const origins = await originsFor(ctx, title ? [{ field: 'title', text: title, sources: ['todo', 'option', 'expense'] }] : [])
  const author = row.created_by && row.created_by !== ctx.userId ? onRoster(ctx, row.created_by) : null
  if (author) origins.current_title = { author_id: author.userId, author_name: author.name, source: 'todo' }
  const preview: EditTodoPreview = {
    content_origin: origins,
    title: row.title,
    new_title: title,
    due_before: source === 'checklist' ? null : label(beforeTrip ? 'before_trip' : 'date', dueDate),
    due_after: sameDue ? null : label(v.due, v.due_date),
  }
  const basis: EditTodoBasis = { ...baseBasis(ctx, state), title: row.title, due_date: dueDate, before_trip: beforeTrip }
  // A tap only for a to-do that is mine alone; anything other people see is reviewed.
  const requires = row.created_by === ctx.userId && row.assigned_to === ctx.userId ? 'tap' : 'review'
  return storeProposal(ctx, { kind: 'edit_todo', params, preview, basis, requires })
}

export const proposeEditTodo: ToolModule = {
  name: 'propose_edit_todo',
  description:
    'Suggest changing the title or due date of one of the PERSON\'S OWN to-dos (todo_ref from get_my_todos or the trip context). Ticking off or unticking is propose_tick_todo. Nothing changes until they approve the card.',
  statusLabel: 'Preparing the change…',
  inputSchema: editTodoSchema,
  run,
}
