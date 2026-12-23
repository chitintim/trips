import { Icon } from '../Icon'
import { useOnline } from '../../../lib/useOnline'

export interface TickCircleProps {
  checked: boolean
  onChange: (checked: boolean) => void
  /** "Mark done: Buy travel insurance". */
  label: string
  disabled?: boolean
}

/** Drawn at 28px with a 44px tap area. A tick is a save: with no connection it is faded, `aria-disabled`, and does nothing. */
export function TickCircle({ checked, onChange, label, disabled }: TickCircleProps) {
  const online = useOnline()
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      data-write=""
      aria-disabled={!online || undefined}
      onClick={() => online && onChange(!checked)}
      className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-control text-[var(--text-secondary)] focus-visible:outline-2 focus-visible:outline-[var(--action)] disabled:cursor-not-allowed disabled:opacity-50 aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
    >
      <span className={`flex h-7 w-7 items-center justify-center rounded-full border-2 ${checked ? 'border-[var(--action)] bg-[var(--action)] text-[var(--on-action)]' : 'border-[var(--border-control)]'}`}>
        {checked && <Icon name="check" size={20} />}
      </span>
    </button>
  )
}
