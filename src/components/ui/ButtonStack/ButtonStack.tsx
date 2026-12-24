import type { ReactNode } from 'react'

/** Full-width buttons one over another, 12px apart. */
export function ButtonStack({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`flex flex-col gap-3 ${className}`.trim()}>{children}</div>
}
