import { Button } from '../../../components/ui'
import { deleteOptionWarning } from '../lib/optionDelete'

interface DeleteOptionConfirmProps {
  /** How many people who still count have picked this option. */
  pickedBy: number
  onConfirm: () => void
  onCancel: () => void
  isLoading?: boolean
}

/** The inline second tap for deleting an option: says what goes with it, then "Delete option" or "Keep it". */
export function DeleteOptionConfirm({ pickedBy, onConfirm, onCancel, isLoading = false }: DeleteOptionConfirmProps) {
  return (
    <div role="group" aria-label="Confirm deleting this option" className="space-y-3 rounded-card bg-[var(--surface-sunken)] p-4">
      <p className="text-body font-medium text-[var(--text-primary)]">Delete this option?</p>
      <p className="text-body text-[var(--text-secondary)]">{deleteOptionWarning(pickedBy)}</p>
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="secondary" size="sm" onClick={onCancel} disabled={isLoading}>
          Keep it
        </Button>
        <Button variant="danger" size="sm" onClick={onConfirm} isLoading={isLoading}>
          Delete option
        </Button>
      </div>
    </div>
  )
}
