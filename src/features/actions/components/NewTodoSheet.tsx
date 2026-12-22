import { Modal } from '../../../components/ui'
import { NEW_TODO_LABEL } from '../lib/todoLabels'

export interface NewTodoSheetProps {
  tripId: string
  isOpen: boolean
  onClose: () => void
}

/** "New to-do" on its own, for the bottom bar's Add sheet. Placeholder: package D4 puts the form in (shared with ActionsSheet). */
export function NewTodoSheet({ isOpen, onClose }: NewTodoSheetProps) {
  return (
    <Modal isOpen={isOpen} onClose={onClose} title={NEW_TODO_LABEL}>
      {null}
    </Modal>
  )
}
