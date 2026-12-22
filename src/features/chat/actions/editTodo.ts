/** Card for changing the title or due date of one of my to-dos: the edit form's columns and write. */
import { actionWhoMode, buildActionColumns } from '../../actions/lib/todoModel'
import { invalidateAfterTodoChange } from '../../../lib/queries/useActions'
import { invalidateAfterChecklistChange } from '../../../lib/queries/useChecklists'
import type { EditTodoParams } from '../lib/payload'
import type { ActionModule, ExecCtx, LiveData } from './types'
import { FINISHED_CARD_MESSAGE, formatDay, isDay, isNonEmptyStr, isObj, isStrOrNull } from './common'

const p = (a: { params: Record<string, unknown> }) => a.params as unknown as EditTodoParams

interface Row {
  title: string
  assigned_to: string | null
  created_by?: string | null
  notes?: string | null
  who_mode?: string | null
  deadline_kind?: string | null
  due_date?: string | null
  section_id?: string | null
}
interface Due {
  title: string
  before_trip: boolean
  due_date: string | null
}

function find(params: Pick<EditTodoParams, 'source' | 'id'>, live: LiveData): Row | undefined {
  return (params.source === 'action' ? live.actions : live.checklists).find((x) => x.id === params.id) as unknown as Row | undefined
}

const stateOf = (r: Row): Due => ({ title: r.title, before_trip: r.deadline_kind === 'before_trip', due_date: r.deadline_kind === 'before_trip' ? null : r.due_date?.slice(0, 10) ?? null })
const sameState = (a: Due, b: Due) => a.title === b.title && a.before_trip === b.before_trip && a.due_date === b.due_date
const dueWords = (d: Due) => (d.before_trip ? 'Before the trip' : d.due_date ? formatDay(d.due_date) : 'No date')

function after(params: EditTodoParams, before: Due): Due {
  const title = params.title ?? before.title
  if (params.due === 'keep') return { ...before, title }
  return { title, before_trip: params.due === 'before_trip', due_date: params.due === 'date' ? params.due_date : null }
}

/** Write `state` onto the to-do the way the edit form does: everything else about it is left alone. */
async function write(params: EditTodoParams, state: Due, ctx: ExecCtx): Promise<void> {
  const row = find(params, ctx.live())
  if (!row) throw new Error('That to-do is no longer on the list.')
  if (params.source === 'checklist') {
    await ctx.deps.updateChecklistItem({ id: params.id, update: { title: state.title, assigned_to: row.assigned_to } })
    return
  }
  const mode = actionWhoMode(row)
  const update = buildActionColumns(
    { title: state.title, notes: row.notes ?? '', mode, personId: mode === 'person' ? row.assigned_to ?? '' : '', beforeTrip: state.before_trip, dueDate: state.due_date ?? '', sectionId: row.section_id ?? '', bring: false },
    row
  )
  await ctx.deps.updateTodo({ id: params.id, update })
}

export const editTodoModule: ActionModule = {
  undoInReview: true,

  validate(x) {
    return (
      (x.source === 'action' || x.source === 'checklist') &&
      isNonEmptyStr(x.id) &&
      isStrOrNull(x.title) &&
      (x.due === 'keep' || x.due === 'before_trip' || x.due === 'none' || (x.due === 'date' && isDay(x.due_date))) &&
      (x.title !== null || x.due !== 'keep')
    )
  },

  view(action, live) {
    const params = p(action)
    const row = find(params, live)
    // The card's own words for a to-do that has since gone: its preview title, else what it was called when the card was made (never "To-do: a to-do").
    const known = [action.preview.title, (action.basis as { title?: unknown }).title, p(action).title].find(isNonEmptyStr)
    const stored = known ?? 'This to-do (no longer on the list)'
    const before = row ? stateOf(row) : { title: stored, before_trip: false, due_date: null }
    const next = after(params, before)
    const name = action.status === 'proposed' ? before.title : stored
    return {
      icon: 'edit',
      title: 'Change a to-do',
      rows: [
        { label: 'To-do', value: name, quoted: true, field: 'current_title' },
        ...(params.title ? [{ label: 'New title', value: params.title, quoted: true, field: 'title' }] : []),
        ...(params.due !== 'keep' ? [{ label: 'Due', value: action.status === 'proposed' && row ? `${dueWords(next)} (was ${dueWords(before)})` : dueWords(next) }] : []),
      ],
      line: params.title ? `Rename "${name}" to "${params.title}"${params.due !== 'keep' ? ` · due ${dueWords(next)}` : ''}` : `"${name}" due ${dueWords(next)}`,
      confirmLabel: 'Save change',
      notes: [],
    }
  },

  recheck(action, live) {
    const params = p(action)
    if (live.finished) return FINISHED_CARD_MESSAGE
    const row = find(params, live)
    if (!row) return 'That to-do is no longer on the list.'
    if (row.created_by !== live.userId && !(row.assigned_to === live.userId && live.canManage)) return 'You can’t edit that to-do.'
    const basis = action.basis as { title?: unknown; due_date?: unknown; before_trip?: unknown }
    const now = stateOf(row)
    const titleMade = params.title === null || now.title === params.title
    const dueMade = params.due === 'keep' || sameState(now, after({ ...params, title: null }, now))
    if (titleMade && dueMade) return 'That change has already been made.'
    if (now.title !== basis.title || (params.source === 'action' && (now.due_date !== (basis.due_date ?? null) || now.before_trip !== basis.before_trip))) {
      return 'That to-do has changed since I suggested this.'
    }
    return null
  },

  async execute(action, ctx) {
    const params = p(action)
    const row = find(params, ctx.live())
    if (!row) throw new Error('That to-do is no longer on the list.')
    const before = stateOf(row)
    const next = after(params, before)
    await write(params, next, ctx)
    return { result: { before, after: next }, doneText: 'To-do updated.' }
  },

  undoBlocked(action, live) {
    const row = find(p(action), live)
    if (!row) return 'That to-do is no longer on the list.'
    const left = action.result?.after
    if (!isObj(left)) return 'Nothing to undo.'
    return sameState(stateOf(row), left as unknown as Due) ? null : 'That to-do has changed since, so it is left as it is.'
  },

  async undo(action, ctx) {
    const before = action.result?.before
    if (!isObj(before) || typeof before.title !== 'string') throw new Error('Nothing to undo.')
    await write(p(action), before as unknown as Due, ctx)
  },

  invalidate(ctx) {
    void invalidateAfterTodoChange(ctx.queryClient, ctx.tripId)
    void invalidateAfterChecklistChange(ctx.queryClient, ctx.tripId)
  },
}
