import { HTMLAttributes, forwardRef, useEffect, useState } from 'react'

// ============================================================================
// TYPES
// ============================================================================

export interface SkeletonProps extends HTMLAttributes<HTMLDivElement> {
  /**
   * Shape variant
   * - text: a single line of text (or multiple with `lines`)
   * - card: a rectangular block sized like a card
   * - avatar: a circle sized like an Avatar
   * - list: a card of 56px rows (icon + two lines), the shape a list of Rows takes
   */
  variant?: 'text' | 'card' | 'avatar' | 'list'

  /**
   * Number of lines (text variant) or rows (list variant)
   */
  lines?: number

  /**
   * Width override (any CSS width value)
   */
  width?: string | number

  /**
   * Height override (any CSS height value), used by 'card'
   */
  height?: string | number

  /** "Loading…", shown above the bars after 400ms: for the first placeholder of a page or a sheet. */
  label?: string
}

// ============================================================================
// COMPONENT
// ============================================================================

const shimmer = 'animate-[fable-skeleton-pulse_1.5s_ease-in-out_infinite] bg-[var(--border-default)]'

export const Skeleton = forwardRef<HTMLDivElement, SkeletonProps>(
  (
    { variant = 'text', lines = 3, width, height, label, className = '', style, ...props },
    ref
  ) => {
    // A quick load says nothing: words that flash by are only noise.
    const [late, setLate] = useState(false)
    useEffect(() => {
      if (!label) return
      const timer = setTimeout(() => setLate(true), 400)
      return () => clearTimeout(timer)
    }, [label])
    const words = label && late ? <p className="text-meta text-[var(--text-secondary)]">{label}</p> : <span className="sr-only">Loading</span>
    if (variant === 'avatar') {
      // Alone it is the status itself; with a label it stands under the words.
      const bar = (
        <div
          ref={label ? undefined : ref}
          role={label ? undefined : 'status'}
          aria-label={label ? undefined : 'Loading'}
          data-skeleton=""
          className={`rounded-full ${shimmer} ${className}`}
          style={{ width: width ?? 40, height: height ?? 40, ...style }}
          {...(label ? {} : props)}
        >
          {!label && words}
        </div>
      )
      return label ? (
        <div ref={ref} role="status" aria-label="Loading" {...props}>
          {words}
          {bar}
        </div>
      ) : (
        bar
      )
    }

    if (variant === 'card') {
      // Alone it is the status itself; with a label it stands under the words.
      const bar = (
        <div
          ref={label ? undefined : ref}
          role={label ? undefined : 'status'}
          aria-label={label ? undefined : 'Loading'}
          data-skeleton=""
          className={`rounded-card ${shimmer} ${className}`}
          style={{ width: width ?? '100%', height: height ?? 120, ...style }}
          {...(label ? {} : props)}
        >
          {!label && words}
        </div>
      )
      return label ? (
        <div ref={ref} role="status" aria-label="Loading" {...props}>
          {words}
          {bar}
        </div>
      ) : (
        bar
      )
    }

    if (variant === 'list') {
      return (
        <div ref={ref} role="status" aria-label="Loading" className={`overflow-hidden rounded-card bg-[var(--surface-raised)] ${className}`} style={style} {...props}>
          {label && late ? <p className="px-4 pt-3 text-meta text-[var(--text-secondary)]">{label}</p> : words}
          {Array.from({ length: lines }).map((_, i) => (
            <div key={i} data-row="" className="row-line flex min-h-14 items-center gap-3 px-4 py-3">
              <div data-skeleton="" className={`h-6 w-6 shrink-0 rounded-full ${shimmer}`} />
              <div className="flex-1 space-y-2">
                <div data-skeleton="" className={`h-3 w-3/5 rounded-badge ${shimmer}`} />
                <div data-skeleton="" className={`h-3 w-1/3 rounded-badge ${shimmer}`} />
              </div>
            </div>
          ))}
        </div>
      )
    }

    // text
    return (
      <div ref={ref} role="status" aria-label="Loading" className={`space-y-2 ${className}`} style={style} {...props}>
        {words}
        {Array.from({ length: lines }).map((_, i) => (
          <div
            key={i}
            data-skeleton=""
            className={`rounded-badge ${shimmer}`}
            style={{
              width: width ?? (i === lines - 1 && lines > 1 ? '70%' : '100%'),
              height: 12,
            }}
          />
        ))}
      </div>
    )
  }
)

Skeleton.displayName = 'Skeleton'
