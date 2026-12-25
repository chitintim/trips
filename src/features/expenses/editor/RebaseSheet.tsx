/**
 * "Somebody else changed this expense": first a choice between the two values where both changed the same thing, then what else they changed. Nothing is
 * saved from here.
 */
import { useId } from 'react'
import { Button, Modal, OptionCard } from '../../../components/ui'
import { keptLine, type CardSide, type Choices, type Rebased } from './rebase'

/** Who saved: the first line, and the name as it follows "Saved by". */
export interface SavedBy {
  line: string
  whose: string
}

const Lines = ({ lines }: { lines: string[] }) => (
  <>
    {lines.map((l, i) => (
      <span key={i} className="block break-words tabular-nums">
        {l}
      </span>
    ))}
  </>
)

export function RebaseSheet({ result, by, choices, onChoose, onApply, onClose }: { result: Rebased; by: SavedBy; choices: Choices; onChoose: (id: string, side: 'mine' | 'theirs') => void; onApply: () => void; onClose: () => void }) {
  const open = result.conflicts.filter((c) => !choices[c.id])
  const ids = useId()
  const chosen = new Set(result.conflicts.map((c) => c.id))
  const rest = result.rows.filter((r) => !chosen.has(r.id))
  const card = (id: string, side: 'mine' | 'theirs', shown: CardSide) => (
    <OptionCard
      kind="one"
      selected={choices[id] === side}
      onClick={() => onChoose(id, side)}
      title={<span className="block break-words tabular-nums">{shown.value}</span>}
      meta={
        <>
          <span className="block">
            {shown.deleted ? 'Deleted' : side === 'mine' ? 'Entered' : 'Saved'} by {side === 'mine' ? 'you' : by.whose}
          </span>
          <Lines lines={shown.lines} />
        </>
      }
    />
  )
  return (
    <Modal
      isOpen
      onClose={onClose}
      title="Someone else changed this expense"
      size="sm"
      showCloseButton={false}
      closeOnBackdropClick={false}
      footer={
        <div className="flex flex-col gap-2">
          {/* Not complete is fixable here: filled, and the tap goes to the first choice still open. */}
          <Button
            type="button"
            variant="primary"
            fullWidth
            missing={open.length === 0 ? null : { text: open.length === 1 ? 'Make the choice above first.' : `${open.length} choices still to make.`, field: `${ids}-group-${open[0].id}` }}
            aria-describedby={open.length === 0 ? `${ids}-next` : undefined}
            onClick={onApply}
          >
            Update my form
          </Button>
          {open.length === 0 && (
            <p id={`${ids}-next`} className="text-center text-meta text-[var(--text-secondary)]">
              Then check it and save.
            </p>
          )}
          <Button type="button" variant="ghost" fullWidth aria-describedby={`${ids}-stays ${ids}-leave`} onClick={onClose}>
            Keep my form as it is
          </Button>
          <p id={`${ids}-stays`} className="text-center text-meta text-[var(--text-secondary)]">
            {keptLine(result)}
          </p>
          <span id={`${ids}-leave`} className="sr-only">
            You will be asked again when you save.
          </span>
        </div>
      }
    >
      <div className="space-y-4">
        <div>
          {/* With nobody to name, the title has already said it. */}
          {by.whose !== 'someone else' && <p className="text-body text-[var(--text-primary)]">{by.line}</p>}
          <p className="text-body text-[var(--text-secondary)]">Nothing is saved until you save the form.</p>
        </div>
        {result.conflicts.map((c) => (
          <div key={c.id} id={`${ids}-group-${c.id}`} role="radiogroup" aria-labelledby={`${ids}-${c.id}`} data-conflict={c.id} className="space-y-2 rounded-control">
            <p id={`${ids}-${c.id}`} className="text-body font-semibold text-[var(--text-primary)]">
              You both changed {c.thing}. Which one do you want?
            </p>
            {c.before !== undefined && <p className="text-meta text-[var(--text-secondary)]">Before, it was {c.before}.</p>}
            {card(c.id, 'theirs', c.their)}
            {card(c.id, 'mine', c.mine)}
          </div>
        ))}
        {result.rows.length === 0 && result.conflicts.length === 0 && <p className="text-body text-[var(--text-primary)]">Some saved details changed. What you typed stays.</p>}
        {rest.length > 0 && (
          <section>
            <h3 className="text-body font-semibold text-[var(--text-primary)]">{result.conflicts.length ? 'Also changed, and already in the new version' : 'What changed'}</h3>
            <ul className="divide-y divide-[var(--border-default)]">
              {rest.map((r, i) => (
                <li key={`${r.id}-${i}`} className="min-h-11 py-2">
                  <span className="block break-words text-body text-[var(--text-primary)]">{r.name}</span>{' '}
                  <span className="block break-words text-body tabular-nums text-[var(--text-secondary)]">{r.text}</span>
                  {r.lines && (
                    <span className="block text-meta text-[var(--text-secondary)]">
                      <Lines lines={r.lines} />
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </Modal>
  )
}
