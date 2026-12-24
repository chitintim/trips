import { useId, useRef } from 'react'
import { Icon } from '../Icon'
import { useCanWrite } from '../../../lib/useCanWrite'
import { useSharedReason } from '../useSharedReason'

export interface TickCircleProps {
  checked: boolean
  onChange: (checked: boolean) => void
  /** "Mark done: Buy travel insurance". */
  label: string
  disabled?: boolean
}

/** Drawn at 28px with a 44px tap area. A tick is a save: while nothing can be saved it is grey with an icon, `aria-disabled`, and does nothing. */
export function TickCircle({ checked, onChange, label, disabled }: TickCircleProps) {
  const cannot = useCanWrite()
  const button = useRef<HTMLButtonElement>(null)
  const ownId = useId()
  const shared = useSharedReason(button, cannot?.text ?? null, ownId)
  const grey = !!cannot || disabled
  return (
    <>
    <button
      ref={button}
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      data-write=""
      aria-disabled={!!cannot || undefined}
      data-blocked={cannot ? '' : undefined}
      aria-describedby={cannot ? (shared ?? ownId) : undefined}
      onClick={() => !cannot && onChange(!checked)}
      className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-control text-[var(--text-secondary)] focus-visible:outline-2 focus-visible:outline-[var(--action)] disabled:cursor-not-allowed aria-disabled:cursor-not-allowed"
    >
      <span
        className={`flex h-7 w-7 items-center justify-center rounded-full ${
          grey
            ? 'border border-[var(--border-default)] bg-[var(--surface-sunken)]'
            : checked
              ? 'border-2 border-[var(--action)] bg-[var(--action)] text-[var(--on-action)]'
              : 'border-2 border-[var(--border-control)]'
        }`}
      >
        {cannot ? <Icon name={cannot.why === 'offline' ? 'offline' : 'blocked'} size={20} /> : checked && <Icon name="check" size={20} />}
      </span>
    </button>
    {cannot && !shared && <span id={ownId} className="sr-only">{cannot.text}</span>}
    </>
  )
}
