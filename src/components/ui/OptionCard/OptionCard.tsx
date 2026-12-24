import { useId, useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from 'react'
import { Icon } from '../Icon'

export interface OptionCardProps {
  title: ReactNode
  meta?: ReactNode
  /**
   * What tapping does, and so what is drawn: `one` a radio circle, `many` a tick box, `rank` a number in the order tapped, `go` a chevron (moves on, selects
   * nothing), `none` a quiet choice such as "No preference".
   */
  kind: 'one' | 'many' | 'rank' | 'go' | 'none'
  selected?: boolean
  /** 1-based, for kind="rank" when selected. */
  rank?: number
  onClick: () => void
  disabled?: boolean
  /** Shown under the text inside the outline, not part of the button (who chose it, a link). */
  footer?: ReactNode
  id?: string
  /** One clean spoken name ("Kappa-tei, £38 each, chosen by 5"); `meta` is then read as the description. */
  label?: string
}

const ARROWS: Record<string, number> = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }
const radiosOf = (from: HTMLElement) => {
  const group = from.closest<HTMLElement>('[role="radiogroup"]')
  return { group, radios: group ? [...group.querySelectorAll<HTMLButtonElement>('[role="radio"]:not(:disabled)')] : [] }
}

/** A choice you tap: answers to a question, "Are you coming?". One outline, one mark, whole card is the target. */
export function OptionCard({ title, meta, kind, selected = false, rank, onClick, disabled, footer, id, label }: OptionCardProps) {
  const metaId = useId()
  const button = useRef<HTMLButtonElement>(null)
  // Inside a radiogroup the cards are one Tab stop (the chosen one, else the first), and the arrows move between them.
  useLayoutEffect(() => {
    const own = button.current
    if (!own || kind !== 'one') return
    const { radios } = radiosOf(own)
    if (radios.length === 0) return
    const stop = radios.find((r) => r.getAttribute('aria-checked') === 'true') ?? radios[0]
    for (const r of radios) r.tabIndex = r === stop ? 0 : -1
  })
  // Arrows choose as they move, as radios do; a group whose choice saves at once says `data-arrows="focus"` and they only move.
  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    const step = kind === 'one' ? ARROWS[e.key] : undefined
    if (!step) return
    const { group, radios } = radiosOf(e.currentTarget)
    const at = radios.indexOf(e.currentTarget)
    if (at < 0) return
    e.preventDefault()
    const next = radios[(at + step + radios.length) % radios.length]
    next.focus()
    if (group?.dataset.arrows !== 'focus') next.click()
  }
  const mark = kind === 'one' || kind === 'many' || kind === 'rank'
  const aria = kind === 'one' ? { role: 'radio', 'aria-checked': selected } : kind === 'many' ? { role: 'checkbox', 'aria-checked': selected } : kind === 'go' ? {} : { 'aria-pressed': selected }
  return (
    <div id={id} className={`rounded-card outline -outline-offset-1 ${disabled ? `bg-[var(--surface-sunken)] outline-[var(--border-default)] ${selected ? 'outline-2' : 'outline-1'}` : selected ? 'bg-[var(--action-soft)] outline-2 outline-[var(--action)]' : `outline-1 ${kind === 'none' ? 'outline-[var(--border-default)]' : 'outline-[var(--border-control)]'}`}`}>
      <button ref={button} type="button" onKeyDown={onKeyDown} {...aria} aria-label={label} aria-describedby={label && meta ? metaId : undefined} onClick={onClick} disabled={disabled} className="flex min-h-14 w-full items-start gap-3 rounded-control px-4 py-3 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--action)] disabled:cursor-not-allowed disabled:[&_span]:text-[var(--text-secondary)]">
        {mark && (
          <span
            aria-hidden="true"
            className={`flex h-7 w-7 shrink-0 items-center justify-center border-2 text-meta font-bold ${kind === 'many' ? 'rounded-badge' : 'rounded-full'} ${selected ? 'border-[var(--action)] bg-[var(--action)] text-[var(--on-action)]' : 'border-[var(--border-control)]'}`}
          >
            {selected && (kind === 'rank' ? rank : <Icon name="check" size={20} />)}
          </span>
        )}
        <span className="min-w-0 flex-1 self-center">
          <span className={`block break-words text-body ${kind === 'none' ? 'text-[var(--text-secondary)]' : 'font-semibold text-[var(--text-primary)]'}`}>{title}</span>
          {meta && <span id={metaId} className="block break-words text-meta text-[var(--text-secondary)]">{meta}</span>}
        </span>
        {kind === 'go' && <Icon name="forward" size={20} className="self-center text-[var(--text-muted)]" />}
      </button>
      {/* 8px between the card's own button and anything tappable under it. */}
      {footer && <div className="px-4 pb-3 pt-4">{footer}</div>}
    </div>
  )
}
