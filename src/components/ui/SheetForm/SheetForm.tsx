import { FormEvent, ReactNode, useEffect, useRef } from 'react'
import { Button, type MissingField } from '../Button'

export interface SheetFormProps {
  /** Runs on Enter in a field or a tap on the submit button. May be async: a second submit is ignored until it settles. */
  onSubmit: () => void | Promise<unknown>
  /** Text on the main button, e.g. "Save". */
  submitLabel: string
  /** Shows the spinner on the main button and keeps double taps out. */
  pending?: boolean
  /** What still has to be filled in: the button stays solid, and tapping it says so and moves to the field (see Button). */
  missing?: MissingField | null
  /** Only for "not possible now" (offline, balances frozen). For an incomplete form use `missing`. */
  submitDisabled?: boolean
  submitVariant?: 'primary' | 'danger'
  /** Text on the secondary button. Shown only together with onCancel. */
  cancelLabel?: string
  onCancel?: () => void
  /** Extra controls on the left of the action row (e.g. a "Delete" button). They must set type="button". */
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
 *  - The action row is sticky at the bottom of the sheet's scrolling body, so Save is never below the fold or the keyboard.
 *  - The last text field gets enterKeyHint="done" and the others "next", unless the field already sets one.
 *  - A sheet with a single field focuses it on open; a sheet with several does not.
 */
export function SheetForm({
  onSubmit,
  submitLabel,
  pending = false,
  missing,
  submitDisabled = false,
  submitVariant = 'primary',
  cancelLabel = 'Cancel',
  onCancel,
  extraActions,
  autoFocusSingleField = true,
  className = '',
  children,
}: SheetFormProps) {
  const formRef = useRef<HTMLFormElement>(null)
  const runningRef = useRef(false)
  const focusedRef = useRef(false)

  // Runs after every render because sheets reveal fields ("Add booking details").
  useEffect(() => {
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
    runningRef.current = true
    try {
      await onSubmit()
    } finally {
      runningRef.current = false
    }
  }

  return (
    <form ref={formRef} onSubmit={handleSubmit} className={`flex flex-col gap-4 ${className}`.trim()}>
      <div className="space-y-4">{children}</div>
      <div className="sticky bottom-0 z-10 flex items-center justify-end gap-3 border-t border-[var(--border-subtle)] bg-[var(--surface-raised)] pb-safe pt-3">
        {extraActions && <div className="mr-auto flex items-center gap-2">{extraActions}</div>}
        {onCancel && (
          <Button type="button" variant="ghost" onClick={onCancel} disabled={pending}>
            {cancelLabel}
          </Button>
        )}
        <Button type="submit" variant={submitVariant} isLoading={pending} disabled={submitDisabled} missing={missing}>
          {submitLabel}
        </Button>
      </div>
    </form>
  )
}

SheetForm.displayName = 'SheetForm'
