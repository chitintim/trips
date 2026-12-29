// A small status marker that always says what it means in words ("Cancelled", "Time clash", "Booked"); the icon is decoration.
// The one-line plan row used to show these as an emoji alone, which a screen reader skipped and a person had to guess.
import type { ReactNode } from 'react'

export type StatusChipTone = 'neutral' | 'warning' | 'danger' | 'success'

const TONE: Record<StatusChipTone, string> = {
  neutral: 'bg-[var(--surface-sunken)] text-[var(--text-secondary)]',
  warning: 'bg-warning-100 text-warning-800 dark:bg-warning-900/40 dark:text-warning-300',
  danger: 'bg-danger-100 text-danger-800 dark:bg-danger-900/40 dark:text-danger-300',
  success: 'bg-success-100 text-success-800 dark:bg-success-900/40 dark:text-success-300',
}

export interface StatusChipProps {
  /** The words. Always shown. */
  children: ReactNode
  icon?: string
  tone?: StatusChipTone
  /** Longer explanation for a hover / long-press (never the only place the meaning lives). */
  title?: string
}

export function StatusChip({ children, icon, tone = 'neutral', title }: StatusChipProps) {
  return (
    <span title={title} className={`inline-flex shrink-0 items-center gap-1 rounded-[var(--radius-sm)] px-1.5 py-0.5 text-xs font-medium ${TONE[tone]}`}>
      {icon && <span aria-hidden="true">{icon}</span>}
      <span>{children}</span>
    </span>
  )
}
