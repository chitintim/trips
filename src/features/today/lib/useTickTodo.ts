import { useState } from 'react'
import { useToast } from '../../../components/ui'
import { useAuth } from '../../../hooks/useAuth'
import { useActions, useToggleActionDone } from '../../../lib/queries/useActions'
import { shouldLogChecklistCompletion, useToggleChecklistItem } from '../../../lib/queries/useChecklists'
import { actionWhoMode } from '../../actions/lib/todoModel'
import { useTripActivityLog } from '../../organizer'
import type { Todo } from '../../../lib/todos/types'
import { tickTarget, todoTitle } from './todoRows'

/** How long a ticked row stays, fading, before it goes. */
export const TICK_FADE_MS = 400

/**
 * Tick a task from Today. It saves at once through the same hooks as the To-dos sheet (and keeps their optimistic update); the message offers Undo.
 * `ticked` holds the rows that are fading out, with the place each had.
 */
export function useTickTodo(tripId: string) {
  const { user } = useAuth()
  const { showToast } = useToast()
  const { data: actions } = useActions(tripId)
  const toggleAction = useToggleActionDone(tripId)
  const toggleItem = useToggleChecklistItem(tripId)
  const logActivity = useTripActivityLog(tripId)
  const [ticked, setTicked] = useState<ReadonlyArray<{ todo: Todo; index: number }>>([])

  const save = (todo: Todo, done: boolean): Promise<unknown> | null => {
    const target = tickTarget(todo)
    if (!target || !user) return null
    if (target.table === 'checklist') return toggleItem.mutateAsync({ id: target.id, done, doneBy: user.id })
    const row = (actions ?? []).find((a) => a.id === target.id)
    if (!row) return null
    const mode = actionWhoMode(row)
    return toggleAction.mutateAsync({ actionId: target.id, isGroupAction: mode === 'everyone', userId: user.id, done, anyone: mode === 'anyone' })
  }

  const failed = () => showToast({ type: 'error', message: "Couldn't update this to-do. Try again." })

  const tick = (todo: Todo, index: number) => {
    const saving = save(todo, true)
    if (!saving) return
    setTicked((list) => [...list, { todo, index }])
    setTimeout(() => setTicked((list) => list.filter((t) => t.todo.id !== todo.id)), TICK_FADE_MS)
    saving.then(
      () => {
        const target = tickTarget(todo)
        if (target?.table === 'checklist' && shouldLogChecklistCompletion(tripId, target.id, Date.now())) {
          logActivity({ verb: 'checklist_completed', entity: { type: 'checklist_item', id: target.id, label: todoTitle(todo) } })
        }
        showToast({ type: 'success', message: 'To-do done', action: { label: 'Undo', onClick: () => void save(todo, false)?.catch(failed) } })
      },
      () => {
        setTicked((list) => list.filter((t) => t.todo.id !== todo.id))
        failed()
      }
    )
  }

  return { ticked, tick }
}
