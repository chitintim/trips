/**
 * The to-do form's state and save, shared by the To-dos sheet (create and edit) and "New to-do" from the Add sheet.
 */
import { useMemo, useState } from 'react'
import { useToast } from '../../../components/ui'
import { useAuth } from '../../../hooks/useAuth'
import { useFormDraft } from '../../../lib/forms/useFormDraft'
import { useActions, useCreateAction, useTodoWhoSupport, useUpdateAction } from '../../../lib/queries/useActions'
import { useCreateChecklistItem, useUpdateChecklistItem } from '../../../lib/queries/useChecklists'
import { useSections } from '../../../lib/queries/usePlanning'
import { useParticipants } from '../../../lib/queries/useTrip'
import { newClientId } from '../../../lib/submitGuard'
import { useTripActivityLog } from '../../organizer/lib/activity'
import { EMPTY_TODO_FORM, buildActionColumns, buildChecklistColumns, formValuesFor, validateTodoForm } from './todoModel'
import type { TodoFormValues, TodoSource, TodoView } from './todoModel'
import { friendlyMessage } from '../../../lib/errors/friendlyError'

export interface SavedTodo {
  /** The row's id, when the write gives it back. */
  id: string | undefined
  source: TodoSource
  created: boolean
}

/** `editing` is read once, when the form opens: a form is mounted for one to-do (or one new one) and unmounted on close. */
export function useTodoForm(tripId: string, editing: TodoView | null) {
  const { user } = useAuth()
  const { showToast } = useToast()
  const { data: participants } = useParticipants(tripId)
  const { data: actions } = useActions(tripId)
  const { data: sections } = useSections(tripId)
  const whoSupported = useTodoWhoSupport()
  const logActivity = useTripActivityLog(tripId)
  const createAction = useCreateAction(tripId)
  const updateAction = useUpdateAction(tripId)
  const createItem = useCreateChecklistItem(tripId)
  const updateItem = useUpdateChecklistItem(tripId)

  const [initial] = useState<TodoFormValues>(() =>
    editing ? formValuesFor(editing, (editing.source === 'action' ? (actions ?? []).find((a) => a.id === editing.id) : undefined) ?? {}) : EMPTY_TODO_FORM
  )
  const isDirtyValues = (v: TodoFormValues) => JSON.stringify(v) !== JSON.stringify(initial)
  // Only a new to-do keeps a draft: an edit always starts from the row being edited.
  const { values, setValues, updateField, clearDraft } = useFormDraft<TodoFormValues>(editing ? `todos-edit:${editing.id}` : `todos-add:${tripId}`, initial, {
    enabled: !editing,
    shouldPersist: isDirtyValues,
  })

  // Questions a to-do can be linked to: any open one, plus the one this to-do is already linked to.
  const sectionChoices = useMemo(
    () => (sections ?? []).filter((s) => s.status !== 'completed' || s.id === editing?.sectionId).map((s) => ({ id: s.id, title: s.title })),
    [sections, editing]
  )

  const save = async (): Promise<SavedTodo | null> => {
    if (!user) return null
    const problem = validateTodoForm(values, { whoSupported, editingSource: editing?.source })
    if (problem) {
      showToast({ type: 'error', message: problem })
      return null
    }
    const bring = editing ? editing.source === 'checklist' : values.bring
    const source: TodoSource = bring ? 'checklist' : 'action'
    try {
      let id = editing?.id
      if (bring) {
        const cols = buildChecklistColumns(values)
        if (editing) await updateItem.mutateAsync({ id: editing.id, update: cols })
        else {
          // The write gives nothing back, so the id is made here: "View" needs it.
          id = newClientId()
          await createItem.mutateAsync({ ...cols, id, created_by: user.id })
          logActivity({ verb: 'checklist_added', entity: { type: 'checklist_item', label: cols.title } })
        }
      } else if (editing) {
        const existing = (actions ?? []).find((a) => a.id === editing.id)
        await updateAction.mutateAsync({ id: editing.id, update: buildActionColumns(values, existing) })
      } else {
        const row = await createAction.mutateAsync({ ...buildActionColumns(values), created_by: user.id })
        id = row?.id
      }
      clearDraft()
      return { id, source, created: !editing }
    } catch (err) {
      showToast({ type: 'error', message: "Couldn't save this to-do", description: friendlyMessage(err) })
      return null
    }
  }

  return {
    values,
    setValues,
    updateField,
    clearDraft,
    isDirty: isDirtyValues(values),
    save,
    isPending: createAction.isPending || updateAction.isPending || createItem.isPending || updateItem.isPending,
    participants: participants ?? [],
    sections: sectionChoices,
    whoSupported,
  }
}
