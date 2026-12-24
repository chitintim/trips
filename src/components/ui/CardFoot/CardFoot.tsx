import type { ReactNode } from 'react'

/** The last line of a card, with a button in it: 8px between the last row and the button. */
export function CardFoot({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`inset-line flex flex-wrap items-center justify-between gap-2 px-2 py-2 ${className}`.trim()}>{children}</div>
}
