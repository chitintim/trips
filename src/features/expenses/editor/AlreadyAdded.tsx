/** "This was already added as ¥4,800. Change it to ¥5,200?": what a repeated create finds. Nothing is written until one of the two is tapped. */
import { Button, Modal } from '../../../components/ui'

export interface AlreadyAddedProps {
  /** The stored total and the one on the form, as said. */
  was: string
  now: string
  /** What differs (see replayDifference). */
  differs: string[]
  /** Why it can only be opened, not changed from here. */
  blocked?: string
  isSaving: boolean
  onChange: () => void
  onLeave: () => void
  onClose: () => void
}

export function AlreadyAdded({ was, now, differs, blocked, isSaving, onChange, onLeave, onClose }: AlreadyAddedProps) {
  const amount = differs.includes('the amount')
  const others = differs.filter((d) => d !== 'the amount')
  return (
    <Modal
      isOpen
      onClose={onClose}
      title={amount ? `This was already added as ${was}. Change it to ${now}?` : `This was already added as ${was}. Change it to what you have now?`}
      size="sm"
      showCloseButton={false}
      closeOnBackdropClick={false}
      footer={
        <div className="flex flex-col gap-2">
          <Button variant="primary" fullWidth write isLoading={isSaving} onClick={onChange}>
            {blocked ? 'Open it' : 'Change it'}
          </Button>
          <Button variant="secondary" fullWidth onClick={onLeave} disabled={isSaving}>
            {amount ? `Leave it at ${was}` : 'Leave it as it is'}
          </Button>
        </div>
      }
    >
      {others.length > 0 && <p className="text-body text-[var(--text-primary)]">Also different: {others.join(', ')}.</p>}
      {blocked && <p className="text-body text-[var(--text-secondary)]">{blocked}</p>}
    </Modal>
  )
}
