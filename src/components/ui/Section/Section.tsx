import { useId, type ReactNode } from 'react'

export interface SectionProps {
  title: ReactNode
  /** Muted number after the title. Hidden when undefined or 0. */
  count?: number
  /** One quiet or outlined button on the right of the heading. */
  action?: ReactNode
  /** Heading level. Page sections are 2 (default); inside a sheet use 3. */
  level?: 2 | 3
  id?: string
  className?: string
  children?: ReactNode
}

/** A heading outside its card, then the content. Space between sections (24px) comes from the parent's `space-y-6`. */
export function Section({ title, count, action, level = 2, id, className = '', children }: SectionProps) {
  const headingId = useId()
  const Heading = level === 2 ? 'h2' : 'h3'
  return (
    <section id={id} aria-labelledby={headingId} className={`scroll-mt-[calc(var(--header-h,0px)+var(--subheader-h,0px)+8px)] ${className}`.trim()}>
      {/* A button in the heading stands clear of whatever can be tapped just under it. */}
      {/* Where the two do not fit side by side (large text on a narrow phone) the button goes under the heading. */}
      <div className={`flex min-h-11 flex-wrap items-center justify-between gap-x-3 gap-y-2 ${action ? 'mb-2' : ''}`}>
        <Heading id={headingId} className="min-w-0 break-words text-heading text-[var(--text-primary)]">
          {title}
          {!!count && <span className="text-[var(--text-muted)]"> {count}</span>}
        </Heading>
        {action && <div className="ml-auto max-w-full">{action}</div>}
      </div>
      {children}
    </section>
  )
}
