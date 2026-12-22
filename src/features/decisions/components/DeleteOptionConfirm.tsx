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
    <div role="group" aria-label="Confirm deleting this option" className="space-y-3 rounded-[var(--radius-lg)] border border-[var(--border-default)] bg-[var(--surface-sunken)] p-3">
      <p className="text-sm font-medium text-[var(--text-primary)]">Delete this option?</p>
      <p className="text-sm text-[var(--text-secondary)]">{deleteOptionWarning(pickedBy)}</p>
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="outline" size="sm" onClick={onCancel} disabled={isLoading}>
          Keep it
        </Button>
        <Button variant="danger" size="sm" onClick={onConfirm} isLoading={isLoading}>
          Delete option
        </Button>
      </div>
    </div>
  )
}
