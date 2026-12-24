import type { ReactNode } from 'react'

export interface CheckRowProps {
  type: 'checkbox' | 'radio'
  checked: boolean
  onChange: (checked: boolean) => void
  title: ReactNode
  /** A second line, 14px. */
  hint?: ReactNode
  name?: string
  value?: string
  id?: string
  disabled?: boolean
}

/** A tick box or a radio with its words: the whole line is the target. Two or more go in a CheckGroup. */
export function CheckRow({ type, checked, onChange, title, hint, name, value, id, disabled }: CheckRowProps) {
  return (
    <label className={`flex min-h-11 items-start gap-3 py-2 ${disabled ? 'cursor-not-allowed' : 'cursor-pointer'}`}>
      <input type={type} id={id} name={name} value={value} checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className="h-6 w-6 shrink-0 accent-[var(--action)]" />
      <span className="min-w-0 flex-1">
        <span className={`block break-words text-body ${disabled ? 'text-[var(--text-secondary)]' : 'text-[var(--text-primary)]'}`}>{title}</span>
        {hint && <span className="block break-words text-meta text-[var(--text-secondary)]">{hint}</span>}
      </span>
    </label>
  )
}
