import { FormEvent, ReactNode, useContext, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Button, type MissingField } from '../Button'
import { ButtonStack } from '../ButtonStack'
import { useCanWrite } from '../../../lib/useCanWrite'
import type { Blocked } from '../blocked'
import { SheetFooterContext } from '../Modal/sheetFooterContext'

export interface SheetFormProps {
  /** Runs on Enter in a field or a tap on the submit button. May be async: a second submit is ignored until it settles. */
  onSubmit: () => void | Promise<unknown>
  /** Text on the main button, e.g. "Save". */
  submitLabel: string
  /** Shows the spinner on the main button and keeps double taps out. */
  pending?: boolean
  /** What still has to be filled in: the button stays filled, and tapping it says so and moves to the field (see Button). */
  missing?: MissingField | null
  /** Why it cannot be saved now, or where that has to be put right (see Button). No signal and an ended sign-in are said without being asked. */
  blocked?: Blocked | null
  /** Only "busy elsewhere". For an incomplete form use `missing`; for a reason, `blocked`. */
  submitDisabled?: boolean
  submitVariant?: 'primary' | 'danger'
  /** With `submitVariant="danger"` and `onCancel`: an outlined way out beside the red button. Otherwise not drawn, a sheet's X closes it. Give the Modal the same handler. */
  cancelLabel?: string
  onCancel?: () => void
  /** Extra controls under the main button (e.g. a "Delete" button). They must set type="button". */
  extraActions?: ReactNode
  /**
   * Focus the field on open when the sheet has exactly one. Sheets with several
   * fields never autofocus: the keyboard would cover the rest of the form.
   */
  autoFocusSingleField?: boolean
  className?: string
  children: ReactNode
}

const FIELD_SELECTOR =
  'input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="file"]):not([type="button"]):not([type="submit"]):not([disabled]), select:not([disabled]), textarea:not([disabled])'

/**
 * The shared body for a sheet that collects input.
 *
 *  - It is a real <form>, so the keyboard's Go/Done key submits.
 *  - A ref guard drops a second submit while the first is still running (a double tap or Enter then tap saves once).
 *  - The button is full width, pinned in the sheet's footer, so Save is never below the fold or the keyboard. Outside a sheet it sits under the fields.
 *  - The last text field gets enterKeyHint="done" and the others "next", unless the field already sets one.
 *  - A sheet with a single field focuses it on open; a sheet with several does not.
 */
export function SheetForm(props: SheetFormProps) {
  const {
    onSubmit,
    submitLabel,
    pending = false,
    missing,
    submitDisabled = false,
    submitVariant = 'primary',
    cancelLabel = 'Keep it',
    onCancel,
    extraActions,
    autoFocusSingleField = true,
    className = '',
    children,
  } = props
  const cannot = useCanWrite()
  const formRef = useRef<HTMLFormElement>(null)
  const runningRef = useRef(false)
  const focusedRef = useRef(false)
  const submitRef = useRef<HTMLButtonElement>(null)
  const formId = useId()
  // A number box holding something that is not a number ("1e") reads as empty to the form. It counts as missing instead, so nothing is
  // saved without it. `sawBadNumber` keeps the line's space afterwards, so the button is not drawn afresh again.
  const [badNumber, setBadNumber] = useState<string | null>(null)
  const [sawBadNumber, setSawBadNumber] = useState(false)
  if (badNumber && !sawBadNumber) setSawBadNumber(true)
  const findBadNumber = () => {
    const box = Array.from(formRef.current?.querySelectorAll<HTMLInputElement>('input[type="number"]:not([disabled])') ?? []).find((i) => i.validity.badInput)
    if (box && !box.id) box.id = `${formId}-number`
    return box?.id ?? null
  }
  const stillMissing = badNumber ? { text: 'Enter a number.', field: badNumber } : missing
  // A caller that passes `missing` at all (an `undefined` when complete included) keeps the line's space; one that never does gets a bare button.
  const buttonMissing = badNumber || sawBadNumber || 'missing' in props ? (stillMissing ?? null) : undefined
  const footer = useContext(SheetFooterContext)
  const claim = footer?.claim
  useLayoutEffect(() => claim?.(), [claim])

  // Runs after every render because sheets reveal fields ("Add booking details"); setting the same value again changes nothing.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => {
    setBadNumber(findBadNumber())
    const form = formRef.current
    if (!form) return
    const fields = Array.from(form.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(FIELD_SELECTOR))
    const inputs = fields.filter((f): f is HTMLInputElement => f instanceof HTMLInputElement)
    const last = fields[fields.length - 1]
    inputs.forEach((input) => {
      if (input.hasAttribute('enterkeyhint')) return
      input.setAttribute('enterkeyhint', input === last ? 'done' : 'next')
    })
    if (autoFocusSingleField && !focusedRef.current && fields.length === 1) {
      focusedRef.current = true
      fields[0].focus()
    }
  })

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (runningRef.current || pending) return
    // Enter can submit without the button having been tapped: let the button say why not, or what is missing.
    if (cannot || props.blocked || stillMissing) {
      submitRef.current?.click()
      return
    }
    const bad = findBadNumber()
    if (bad) {
      setBadNumber(bad)
      return
    }
    runningRef.current = true
    try {
      await onSubmit()
    } finally {
      runningRef.current = false
    }
  }

  const submit = (
    // The button can be drawn outside the <form> (in the sheet's footer), so it names its form.
    <Button
      ref={submitRef}
      type="submit"
      form={formId}
      fullWidth
      // Deleting is only filled red once everything it asks for is there.
      variant={submitVariant === 'danger' && stillMissing ? 'danger-outline' : submitVariant}
      isLoading={pending}
      disabled={submitDisabled}
      missing={buttonMissing}
      {...('blocked' in props ? { blocked: props.blocked ?? null } : {})}
      write
    >
      {submitLabel}
    </Button>
  )
  const actions = (
    <ButtonStack>
      {submitVariant === 'danger' && onCancel ? (
        // What cannot be undone has a plain way out next to it.
        <div className="flex items-start gap-3">
          <Button type="button" variant="secondary" fullWidth onClick={onCancel} disabled={pending}>
            {cancelLabel}
          </Button>
          {submit}
        </div>
      ) : (
        submit
      )}
      {extraActions && <div className="flex flex-wrap items-center justify-center gap-2">{extraActions}</div>}
    </ButtonStack>
  )

  return (
    // noValidate: the browser's own url, min and max checks would block a save without a word of ours.
    <form ref={formRef} id={formId} noValidate onSubmit={handleSubmit} onInput={() => setBadNumber(findBadNumber())} className={`flex flex-col gap-4 ${className}`.trim()}>
      <div className="space-y-4">{children}</div>
      {footer ? footer.node && createPortal(actions, footer.node) : actions}
    </form>
  )
}

SheetForm.displayName = 'SheetForm'
