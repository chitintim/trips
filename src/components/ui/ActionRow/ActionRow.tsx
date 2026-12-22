import type { ReactNode } from 'react'

export interface ActionRowProps {
  /** Ordinary actions ("Edit", "Give it back"), left to right. */
  children?: ReactNode
  /** The destructive one, a `danger-quiet` button: far right, at least 24px from the others, or on a line of its own when there is no room. */
  danger?: ReactNode
  className?: string
}

/** The actions at the end of a sheet or a table row. Edit and Delete are never side by side. */
export function ActionRow({ children, danger, className = '' }: ActionRowProps) {
  return (
    <div role="group" aria-label="Actions" className={`flex flex-wrap items-center gap-x-6 gap-y-3 ${className}`.trim()}>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
      {danger && <div className="ml-auto">{danger}</div>}
    </div>
  )
}
