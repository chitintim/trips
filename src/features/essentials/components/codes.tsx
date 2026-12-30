import { useState } from 'react'
import { Banner, Button, Card, ConfirmDiscardSheet, Icon, Input, Modal, Row, Select, SheetForm, useToast } from '../../../components/ui'
import { CopyText } from '../../../components/ui/CopyText'
import { focusThing } from '../../../components/ui/focusThing'
import { useUnsavedChangesGuard } from '../../../lib/forms'
import type { Essential, EssentialKind, UseEssentialsResult } from '../../../lib/queries/useEssentials'
import { useTripToday } from '../../../lib/time'
import { codeSeenLine, type CodesTrip } from '../lib/codesWords'
import { friendlyMessage } from '../../../lib/errors/friendlyError'

export const KINDS: ReadonlyArray<{ value: EssentialKind; label: string }> = [
  { value: 'wifi', label: 'Wi-Fi' },
  { value: 'door', label: 'Door code' },
  { value: 'contact', label: 'Phone number' },
  { value: 'other', label: 'Something else' },
]

const ICON = { wifi: 'key', door: 'lock', contact: 'message', other: 'info' } as const

/** One code or number with Copy. An organiser's tap opens it to change. */
export function CodeRow({ item, onEdit, compact = false }: { item: Essential; onEdit?: (item: Essential) => void; compact?: boolean }) {
  return (
    <Row
      data-testid="code-row"
      leading={<Icon name={ICON[item.kind]} />}
      title={item.label}
      // On a short screen the two lines sit closer, still 8px from the next row's "Copy".
      className={compact ? '[&>button]:!py-1 [&>div]:!min-h-11 [&>div]:!py-1' : ''}
      meta={<span className="select-text">{item.value}</span>}
      chevron={false}
      onClick={onEdit ? () => onEdit(item) : undefined}
      aria-haspopup={onEdit ? 'dialog' : undefined}
      action={<CopyText text={item.value} what={item.label} />}
    />
  )
}

export function CodesSheet({ items, onClose, onEdit, onAdd }: { items: Essential[]; onClose: () => void; onEdit?: (item: Essential) => void; onAdd?: () => void }) {
  return (
    <Modal isOpen onClose={onClose} title="Codes and numbers" size="md">
      <div className="space-y-4">
        {items.length > 0 ? (
          <Card noPadding>
            {items.map((item) => (
              <CodeRow key={item.id} item={item} onEdit={onEdit} />
            ))}
          </Card>
        ) : (
          <p className="text-body text-[var(--text-muted)]">Nothing has been added yet.</p>
        )}
        {onAdd && (
          <Button write data-testid="add-code" variant="secondary" fullWidth onClick={onAdd}>
            Add a code or number
          </Button>
        )}
      </div>
    </Modal>
  )
}

const same = (a: Essential, b: Essential) => a.kind === b.kind && a.label === b.label && a.value === b.value

/**
 * Add, change or remove one code or number (organisers). If somebody else changes or removes it while this is open, that is said and nothing is
 * written until the button is pressed again.
 */
export function CodeEditor({ trip, essentials, editing, onClose }: { trip: CodesTrip; essentials: UseEssentialsResult; editing: Essential | null; onClose: () => void }) {
  const { showToast } = useToast()
  const today = useTripToday(trip as unknown as { time_zone?: string | null })
  const [seen, setSeen] = useState<Essential | null>(editing)
  const [kind, setKind] = useState<EssentialKind>(editing?.kind ?? 'wifi')
  const [label, setLabel] = useState(editing?.label ?? '')
  const [value, setValue] = useState(editing?.value ?? '')
  const [notice, setNotice] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const live = seen ? essentials.items.find((i) => i.id === seen.id) : undefined
  const dirty = kind !== (editing?.kind ?? 'wifi') || label !== (editing?.label ?? '') || value !== (editing?.value ?? '')
  const { confirmClose, guardProps } = useUnsavedChangesGuard(dirty)

  /** True when the write must wait: the thing is not what this form was opened on. */
  const overtaken = () => {
    if (!seen) return false
    if (!live) {
      setSeen(null)
      setNotice('Someone else removed this while you were editing. Press the button again to add it back.')
      return true
    }
    if (!same(live, seen)) {
      setSeen(live)
      setNotice(`Someone else changed this while you were editing: it is now "${live.label}: ${live.value}". Press the button again to use yours.`)
      return true
    }
    return false
  }

  const run = async (work: () => Promise<void>, failure: string, done: string) => {
    setPending(true)
    try {
      await work()
      showToast({ type: 'success', message: done })
      onClose()
    } catch (err) {
      showToast({ type: 'error', message: failure, description: friendlyMessage(err) })
    } finally {
      setPending(false)
    }
  }

  const save = () => {
    if (overtaken()) return
    return run(() => essentials.save({ ...(seen && { id: seen.id }), kind, label: label.trim(), value: value.trim() }), "Couldn't save it", 'Saved')
  }
  // Removing is for everybody and cannot be undone: it is asked first. The value is not repeated here, in a message or in any log.
  const [asking, setAsking] = useState(false)
  const askRemove = () => {
    if (!seen || overtaken()) return
    setAsking(true)
  }
  const remove = () => {
    if (!seen || overtaken()) return setAsking(false)
    return run(
      async () => {
        await essentials.remove(seen.id)
        // What was tapped has gone: on to the next code, or to where one is added. After the closing sheets have had their say.
        setTimeout(() => {
          const sheet = [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].pop() ?? document
          focusThing(sheet.querySelector<HTMLElement>('[data-testid="code-row"] button, [data-testid="add-code"] button, button[data-testid="add-code"]') ?? document.querySelector<HTMLElement>('main'))
        }, 50)
      },
      "Couldn't remove it",
      'Removed'
    )
  }

  const missing = !label.trim() ? { text: 'Give it a name, like "Front door".', field: 'code-label' } : !value.trim() ? { text: 'Type the code or number.', field: 'code-value' } : null

  return (
    <Modal isOpen onClose={() => confirmClose(onClose)} title={editing ? 'Change code or number' : 'Add a code or number'} size="md">
      <SheetForm
        onSubmit={save}
        submitLabel="Save"
        pending={pending}
        missing={missing}
        autoFocusSingleField={false}
        extraActions={
          seen ? (
            <Button write type="button" variant="danger-quiet" aria-haspopup="dialog" onClick={askRemove}>
              Remove
            </Button>
          ) : undefined
        }
      >
        {notice && <Banner tone="warn" role="alert" title={notice} />}
        <Select label="What kind" value={kind} onChange={(e) => setKind(e.target.value as EssentialKind)} options={[...KINDS]} />
        <Input id="code-label" label="Label" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. Chalet front door" />
        <Input id="code-value" label="Code or number" value={value} onChange={(e) => setValue(e.target.value)} autoComplete="off" />
        <p className="text-meta text-[var(--text-muted)]">{codeSeenLine(trip, today)}</p>
      </SheetForm>
      {asking && seen && (
        <Modal isOpen onClose={() => !pending && setAsking(false)} title="Remove this code?" size="sm">
          <div className="space-y-4">
            <p className="break-words text-body text-[var(--text-secondary)]">“{seen.label}” goes for everyone on the trip. This can't be undone.</p>
            <div className="flex flex-wrap gap-3">
              <Button className="min-w-[min(7rem,100%)] flex-1" variant="secondary" onClick={() => !pending && setAsking(false)}>
                Keep it
              </Button>
              <Button write className="min-w-[min(7rem,100%)] flex-1" variant="danger" isLoading={pending} onClick={remove}>
                Remove code
              </Button>
            </div>
          </div>
        </Modal>
      )}
      <ConfirmDiscardSheet isOpen={guardProps.showConfirm} onKeep={guardProps.onKeep} onDiscard={guardProps.onDiscard} />
    </Modal>
  )
}
