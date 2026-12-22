import { useMemo, useState } from 'react'
import { offerable } from '../../../lib/deletedMember'
import { ConfirmDiscardSheet, Disclosure, Input, Modal, Select, SheetForm, TextArea } from '../../../components/ui'
import { useUnsavedChangesGuard } from '../../../lib/forms'
import { ADD_TODO_LABEL, NEW_TODO_LABEL, WHO_ANYONE, WHO_EVERYONE } from '../lib/todoLabels'
import { applyWhoSelect, personSelectValue, whoSelectValue } from '../lib/todoModel'
import type { TodoView } from '../lib/todoModel'
import { useTodoForm } from '../lib/useTodoForm'
import type { SavedTodo } from '../lib/useTodoForm'

export interface TodoFormModalProps {
  tripId: string
  /** null = a new to-do. Otherwise the row being edited (fixes the kind). */
  editing: TodoView | null
  onClose: () => void
  onSaved?: (saved: SavedTodo) => void
}

const TITLE_ID = 'todo-title'
const DATE_ID = 'todo-date'
const CHECKBOX = 'h-6 w-6 shrink-0 accent-[var(--action)]'

/**
 * Create / edit a to-do: Title, Who, When. The rest (linked question, notes, "something to bring") sits under "More options".
 * The kind (to-do vs something to bring) is fixed when editing: it decides the table. Mounted only while open.
 */
export function TodoFormModal({ tripId, editing, onClose, onSaved }: TodoFormModalProps) {
  const { values, setValues, updateField, clearDraft, isDirty, save, isPending, participants, sections, whoSupported } = useTodoForm(tripId, editing)
  const bring = editing ? editing.source === 'checklist' : values.bring
  const allowAnyone = bring || whoSupported
  // "On a date" is chosen before there is a date, so it is remembered here.
  const [dated, setDated] = useState(() => !!values.dueDate)
  const when = values.beforeTrip ? 'before' : dated || values.dueDate ? 'date' : 'none'

  const { confirmClose, guardProps } = useUnsavedChangesGuard(isDirty)
  const close = () => confirmClose(onClose)

  const whoOptions = useMemo(
    () => [
      ...(!bring ? [{ value: 'everyone', label: WHO_EVERYONE }] : []),
      ...(allowAnyone ? [{ value: 'anyone', label: WHO_ANYONE }] : []),
      ...offerable(participants, [values.personId])
        .filter((p) => p.active !== false)
        .map((p) => ({ value: personSelectValue(p.user_id), label: p.user?.full_name || p.user?.email || 'Unknown' })),
    ],
    [participants, allowAnyone, bring, values.personId]
  )

  const setBring = (next: boolean) => {
    // Something to bring cannot be Everyone (the bring list has one tick per item), and has no due date or question.
    if (next && values.mode === 'everyone') setValues({ ...values, bring: true, mode: 'anyone', personId: '', sectionId: '' })
    else updateField('bring', next)
  }

  const setWhen = (next: string) => {
    setDated(next === 'date')
    setValues({ ...values, beforeTrip: next === 'before', dueDate: next === 'date' ? values.dueDate : '' })
  }

  const missing = !values.title.trim()
    ? { text: 'Add a title.', field: TITLE_ID }
    : !bring && when === 'date' && !values.dueDate
      ? { text: 'Choose a date.', field: DATE_ID }
      : null

  const submit = async () => {
    if (missing) return
    const saved = await save()
    if (!saved) return
    onSaved?.(saved)
    onClose()
  }

  return (
    <Modal isOpen onClose={close} closeDisabled={isPending} size="sm" title={editing ? 'Edit to-do' : NEW_TODO_LABEL}>
      <SheetForm onSubmit={submit} submitLabel={editing ? 'Save' : ADD_TODO_LABEL} pending={isPending} missing={missing}>
        <Input
          id={TITLE_ID}
          label="Title"
          value={values.title}
          onChange={(e) => updateField('title', e.target.value)}
          placeholder={bring ? 'e.g. Bluetooth speaker' : 'e.g. Book the villa'}
          autoFocus
        />
        <Select
          label="Who"
          value={whoSelectValue(values)}
          onChange={(e) => setValues({ ...values, ...applyWhoSelect(e.target.value) })}
          options={whoOptions}
          helperText={
            values.mode === 'everyone'
              ? 'Each person ticks it off for themselves.'
              : values.mode === 'anyone'
                ? 'The first person to say "I\'ll do it" owns it, and it moves to their list.'
                : 'Only they (or an organiser) can tick it off.'
          }
        />
        {!bring && (
          <Select
            label="When"
            value={when}
            onChange={(e) => setWhen(e.target.value)}
            options={[
              ...(whoSupported ? [{ value: 'none', label: 'No date' }] : []),
              { value: 'before', label: 'Before the trip starts' },
              { value: 'date', label: 'On a date' },
            ]}
          />
        )}
        {!bring && when === 'date' && <Input id={DATE_ID} label="Due date" type="date" value={values.dueDate} onChange={(e) => updateField('dueDate', e.target.value)} />}
        {!bring && when !== 'none' && (
          <p className="text-meta text-[var(--text-muted)]">
            With a due date, reminder emails go to whoever it is for: 7 days before, 1 day before, and once overdue. The organiser can turn this off for the whole trip in
            Reminder settings.
          </p>
        )}

        {(!bring || !editing) && (
          <div className="-mx-4">
            <Disclosure title="More options" defaultOpen={!!editing && !!(values.notes || values.sectionId)}>
              <div className="space-y-4 px-4 pb-2">
                {!bring && (
                  <>
                    <Select
                      label="Linked question (optional)"
                      value={values.sectionId}
                      onChange={(e) => updateField('sectionId', e.target.value)}
                      options={[{ value: '', label: 'None' }, ...sections.map((s) => ({ value: s.id, label: s.title }))]}
                      helperText="Ticks off when the person answers, or when the question closes."
                    />
                    <TextArea label="Notes" value={values.notes} onChange={(e) => updateField('notes', e.target.value)} rows={2} />
                  </>
                )}
                {!editing && (
                  <label className="flex min-h-11 cursor-pointer items-center gap-3">
                    <input type="checkbox" checked={values.bring} onChange={(e) => setBring(e.target.checked)} className={CHECKBOX} />
                    <span className="text-body text-[var(--text-primary)]">It&apos;s something to bring</span>
                  </label>
                )}
              </div>
            </Disclosure>
          </div>
        )}
      </SheetForm>

      <ConfirmDiscardSheet
        isOpen={guardProps.showConfirm}
        onKeep={guardProps.onKeep}
        onDiscard={() => {
          clearDraft()
          guardProps.onDiscard()
        }}
      />
    </Modal>
  )
}
