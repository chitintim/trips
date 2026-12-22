import { useNavigate } from 'react-router-dom'
import { useToast } from '../../../components/ui'
import { DEEP_LINKS } from '../../../lib/todos/copy'
import { TODO_ADDED } from '../lib/todoLabels'
import { TodoFormModal } from './TodoFormModal'

export interface NewTodoSheetProps {
  tripId: string
  isOpen: boolean
  onClose: () => void
}

/** "New to-do" on its own, for the bottom bar's Add sheet: the same form as the To-dos sheet. "View" opens that sheet at the new row. */
export function NewTodoSheet({ tripId, isOpen, onClose }: NewTodoSheetProps) {
  const navigate = useNavigate()
  const { showToast } = useToast()
  if (!isOpen) return null
  return (
    <TodoFormModal
      tripId={tripId}
      editing={null}
      onClose={onClose}
      onSaved={({ id, source }) => {
        const link = !id ? null : source === 'checklist' ? DEEP_LINKS.bring(id) : DEEP_LINKS.todo(id)
        showToast({ type: 'success', message: TODO_ADDED, action: link ? { label: 'View', onClick: () => navigate(`/${tripId}${link}`) } : undefined })
      }}
    />
  )
}
