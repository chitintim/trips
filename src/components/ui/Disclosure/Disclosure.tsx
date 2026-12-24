import { useId, useState, type ReactNode } from 'react'
import { Icon } from '../Icon'

export interface DisclosureProps {
  title: ReactNode
  meta?: ReactNode
  defaultOpen?: boolean
  /** Pass both to control it from outside (a deep link that must open it). */
  open?: boolean
  onOpenChange?: (open: boolean) => void
  children: ReactNode
}

/** A row that opens in place: "More options", "Recent activity". Replaces every hand-made triangle. */
export function Disclosure({ title, meta, defaultOpen = false, open, onOpenChange, children }: DisclosureProps) {
  const [inner, setInner] = useState(defaultOpen)
  const isOpen = open ?? inner
  const bodyId = useId()
  return (
    // Its own line, 16px in, when it follows something; none as the first of its box.
    <div data-disclosure="" className="row-line">
      {/* A row that opens in place: like any two rows of a list, it may touch its neighbours. */}
      <button
        data-row=""
        type="button"
        aria-expanded={isOpen}
        aria-controls={isOpen ? bodyId : undefined}
        onClick={() => {
          setInner(!isOpen)
          onOpenChange?.(!isOpen)
        }}
        className="flex min-h-14 w-full items-center gap-[12px] px-[16px] py-3 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--action)]"
      >
        <span className="min-w-0 flex-1">
          <span className="block break-words text-body font-medium text-[var(--text-primary)]">{title}</span>
          {meta && <span className="block break-words text-meta text-[var(--text-muted)]">{meta}</span>}
        </span>
        <Icon name={isOpen ? 'up' : 'down'} size={20} className="text-[var(--text-muted)]" />
      </button>
      {isOpen && <div id={bodyId} className="pt-2">{children}</div>}
    </div>
  )
}
