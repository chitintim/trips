import { Button } from '../Button'
import { ButtonStack } from '../ButtonStack'
import { SheetFooter } from './SheetFooter'

export interface SheetDoneProps {
  /** Closes the sheet: the same handler as the Modal's `onClose`. */
  onDone: () => void
  /** Filled, where answering is what the sheet is for (an open question, the ideas). Outlined everywhere else. */
  primary?: boolean
}

/** The pinned "Done" of a sheet where every choice saves as it is made, with a line that says so. A sheet with a Save button does not need it. */
export function SheetDone({ onDone, primary = false }: SheetDoneProps) {
  return (
    <SheetFooter>
      <ButtonStack>
        <Button variant={primary ? 'primary' : 'secondary'} fullWidth onClick={onDone}>
          Done
        </Button>
        <p className="text-center text-meta text-[var(--text-muted)]">Changes save as you make them.</p>
      </ButtonStack>
    </SheetFooter>
  )
}
