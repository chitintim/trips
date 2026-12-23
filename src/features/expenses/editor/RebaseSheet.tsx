/** "Somebody else changed this expense": what they changed, and which of the two to keep where both did. Nothing is saved from here. */
import { Button, Modal, OptionCard } from '../../../components/ui'
import type { ChangedRow, Choices, Rebased } from './rebase'

const Lines = ({ lines }: { lines: string[] }) => (
  <>
    {lines.map((l) => (
      <span key={l} className="block break-words tabular-nums">
        {l}
      </span>
    ))}
  </>
)

/** "Was" or "Now": one figure beside the word, or a short list under it. */
const Figures = ({ word, lines }: { word: string; lines: string[] }) => (
  <p className="flex gap-3 text-body text-[var(--text-primary)]">
    <span className="w-10 shrink-0 text-[var(--text-secondary)]">{word}</span>
    <span className="min-w-0">
      <Lines lines={lines} />
    </span>
  </p>
)

export function RebaseSheet({ result, choices, onChoose, onApply, onClose }: { result: Rebased; choices: Choices; onChoose: (id: string, side: 'mine' | 'theirs') => void; onApply: () => void; onClose: () => void }) {
  const open = result.conflicts.filter((c) => !choices[c.id])
  return (
    <Modal isOpen onClose={onClose} title="Someone else changed this" size="sm" showCloseButton={false} closeOnBackdropClick={false}>
      <div className="space-y-4">
        <p className="text-body text-[var(--text-secondary)]">Nothing has been saved. Your own changes are kept.</p>
        {(result.rows.length ? result.rows : [{ name: 'Some of its saved details changed' }]).map((r: ChangedRow) => (
          <section key={r.name} aria-label={r.name} className="space-y-1">
            <h3 className="text-body font-semibold text-[var(--text-primary)]">{r.name}</h3>
            {r.was && r.now ? (
              <>
                <Figures word="Was" lines={r.was} />
                <Figures word="Now" lines={r.now} />
              </>
            ) : (
              <p className="text-meta text-[var(--text-secondary)]">Saved again by them.</p>
            )}
          </section>
        ))}
        {result.conflicts.map((c) => (
          <div key={c.id} role="group" aria-label={c.label} className="space-y-2">
            <p className="text-body font-medium text-[var(--text-primary)]">You both changed: {c.label}</p>
            {/* A whole card to tap: what it will save, then each person's figure. */}
            <OptionCard kind="none" selected={choices[c.id] === 'theirs'} onClick={() => onChoose(c.id, 'theirs')} title={c.theirsTitle} meta={c.theirsLines && <Lines lines={c.theirsLines.slice(1)} />} />
            <OptionCard kind="none" selected={choices[c.id] === 'mine'} onClick={() => onChoose(c.id, 'mine')} title={c.mineTitle} meta={c.mineLines && <Lines lines={c.mineLines.slice(1)} />} />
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
