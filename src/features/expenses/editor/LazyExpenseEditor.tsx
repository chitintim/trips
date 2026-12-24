/**
 * The expense form, for the screens that open it: a chunk of its own, fetched once the trip page has been idle, or at once when "Add expense" is
 * touched (loadExpenseEditor.ts). Without signal it comes from the app's kept files (public/sw.js). Until it is there a sheet of the form's size
 * stands in; a chunk that will not come says so, and nothing typed or kept is lost (the form holds none of it).
 */
import { Component, Suspense, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { Button, Modal, Skeleton } from '../../../components/ui'
import { isSiteReachable } from '../../../lib/chunkRecovery'
import { lazyWithRetry } from '../../../lib/lazyWithRetry'
import { appIsKept } from '../../../lib/offline/keepApp'
import { reportError } from '../../../lib/reportError'
import { markUnsaved } from '../../../lib/unfinishedWork'
import type { ExpenseEditorWizardProps } from './ExpenseEditorWizard'
import { expenseEditorIfHere, loadExpenseEditor, type Form } from './loadExpenseEditor'

const FORM_FAILED = "Couldn't open the form. Try again."
const FORM_NOT_KEPT = "There's no signal, and this phone hadn't finished saving the app."

/** A lazy component that has failed stays failed, so each try takes a new one. */
let waiting = lazyWithRetry(loadExpenseEditor)

class Failure extends Component<{ children: ReactNode; fallback: ReactNode; onError: () => void }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  componentDidCatch(error: Error) {
    reportError(error, 'expense-form')
    this.props.onError()
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children
  }
}

function Waiting({ props, children }: { props: ExpenseEditorWizardProps; children: ReactNode }) {
  // A chunk that fails asks for a reload (lib/chunkRecovery.ts). Not under this sheet: it says so itself, and the reload is offered instead.
  useEffect(() => markUnsaved(), [])
  return (
    <Modal isOpen onClose={props.onClose} title={props.editingExpense ? 'Edit expense' : 'Add expense'} size="lg">
      <div className="min-h-[70dvh] space-y-4">{children}</div>
    </Modal>
  )
}

/**
 * After the form in the same Suspense: the field the form focused as it arrived keeps the focus. The sheet that stood in closes in the same
 * commit and would hand the focus back to the button underneath, after the form had taken it.
 */
function KeepFocus({ field }: { field: RefObject<HTMLElement | null> }) {
  useEffect(() => {
    field.current?.focus({ preventScroll: true })
  }, [field])
  return null
}

/** The first field to take the focus while the form is on its way. */
function useFirstField() {
  const field = useRef<HTMLElement | null>(null)
  useLayoutEffect(() => {
    const taken = (e: FocusEvent) => {
      if (e.target instanceof HTMLElement && e.target.matches('input, textarea, select')) field.current ??= e.target
    }
    document.addEventListener('focusin', taken)
    return () => document.removeEventListener('focusin', taken)
  }, [])
  return field
}

function Loading(props: ExpenseEditorWizardProps) {
  // Settled for as long as this form is open: changing the element's type would start the form again.
  const [View, setView] = useState<Form>(() => expenseEditorIfHere() ?? waiting)
  const [attempt, setAttempt] = useState(0)
  const [notKept, setNotKept] = useState(false)
  const field = useFirstField()
  const failed = (
    <Waiting props={props}>
      <p role="alert" className="text-body text-[var(--text-primary)]">
        {FORM_FAILED}
      </p>
      {notKept && <p className="text-body text-[var(--text-secondary)]">{FORM_NOT_KEPT}</p>}
      <Button
        fullWidth
        onClick={async () => {
          try {
            await loadExpenseEditor()
          } catch {
            // The browser remembers a file that would not load: only a fresh page asks for it again. Nothing is in the form to lose; what was
            // typed or kept is in storage. With no server, the sheet stays.
            if (await isSiteReachable()) window.location.reload()
            return
          }
          waiting = lazyWithRetry(loadExpenseEditor)
          setView(() => expenseEditorIfHere() ?? waiting)
          setAttempt((n) => n + 1)
        }}
      >
        Try again
      </Button>
    </Waiting>
  )
  return (
    <Failure
      key={attempt}
      fallback={failed}
      onError={() => {
        if (!navigator.onLine) void appIsKept().then((kept) => setNotKept(!kept))
      }}
    >
      <Suspense
        fallback={
          <Waiting props={props}>
            <Skeleton variant="list" lines={4} />
          </Waiting>
        }
      >
        <View {...props} />
        <KeepFocus field={field} />
      </Suspense>
    </Failure>
  )
}

export function LazyExpenseEditor(props: ExpenseEditorWizardProps) {
  // A closed editor that has never been opened draws nothing and fetches nothing.
  const [opened, setOpened] = useState(props.isOpen)
  if (props.isOpen && !opened) setOpened(true)
  return opened ? <Loading {...props} /> : null
}
