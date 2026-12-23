/** "Somebody else changed this expense": what they changed, and which of the two to keep where both did. Nothing is saved from here. */
import { Button, Chip, Modal } from '../../../components/ui'
import type { Choices, Rebased } from './rebase'

export function RebaseSheet({ result, choices, onChoose, onApply, onClose }: { result: Rebased; choices: Choices; onChoose: (id: string, side: 'mine' | 'theirs') => void; onApply: () => void; onClose: () => void }) {
  const open = result.conflicts.filter((c) => !choices[c.id])
  return (
    <Modal isOpen onClose={onClose} title="Someone else changed this" size="sm" showCloseButton={false} closeOnBackdropClick={false}>
      <div className="space-y-4">
        <p className="text-body text-[var(--text-secondary)]">Nothing has been saved. Your own changes are kept.</p>
        <ul className="space-y-1 text-body text-[var(--text-primary)]">
          {(result.changes.length ? result.changes : ['Some of its saved details changed.']).map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ul>
        {result.conflicts.map((c) => (
          <div key={c.id} role="group" aria-label={c.label} className="space-y-2">
            <p className="text-label text-[var(--text-primary)]">You both changed: {c.label}</p>
            <div className="flex flex-wrap gap-2">
              <Chip selected={choices[c.id] === 'mine'} onClick={() => onChoose(c.id, 'mine')}>
                Keep yours: {c.yours}
              </Chip>
              <Chip selected={choices[c.id] === 'theirs'} onClick={() => onChoose(c.id, 'theirs')}>
                Use theirs: {c.theirs}
              </Chip>
            </div>
          </div>
        ))}
        <div className="flex flex-col gap-2">
          <Button type="button" variant="primary" fullWidth missing={open.length ? { text: `Choose for ${open[0].label} first` } : null} onClick={onApply}>
            Continue editing
          </Button>
          <Button type="button" variant="ghost" fullWidth onClick={onClose}>
            Not now
          </Button>
        </div>
      </div>
    </Modal>
  )
}
