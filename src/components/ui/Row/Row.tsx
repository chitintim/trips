import type { ReactNode } from 'react'
import { Link, type To } from 'react-router-dom'
import { Icon } from '../Icon'
import { useOnline } from '../../../lib/useOnline'
import { MetaText, keepHyphenated } from '../MetaText'

export type RowTone = 'muted' | 'danger' | 'warn' | 'success'

export interface RowProps {
  /** 16px, wraps, never cut. */
  title: ReactNode
  /** One second line, 14px. */
  meta?: ReactNode
  metaTone?: RowTone
  /** Not tappable: an icon, an avatar, a time. */
  leading?: ReactNode
  /** Tappable on its own, before the row: a TickCircle. */
  control?: ReactNode
  /** One thing on the right, not tappable: an amount, a Badge. Row draws the chevron itself. */
  trailing?: ReactNode
  /** Tappable on its own, after the row: an IconButton or a small Button. */
  action?: ReactNode
  /** The whole row is the target. At most one of onClick / to / href. */
  onClick?: () => void
  to?: To
  href?: string
  /** Default: shown when the row opens something and has no `action`. */
  chevron?: boolean
  disabled?: boolean
  /** The row saves something, or opens the form that does: with no connection it is faded, `aria-disabled` and does nothing (see Button). */
  write?: boolean
  /** Names the row for screen readers when the title is not enough. */
  label?: string
  'aria-expanded'?: boolean
  'aria-haspopup'?: 'dialog' | 'menu'
  id?: string
  'data-testid'?: string
  className?: string
}

const TONE: Record<RowTone, string> = {
  muted: 'text-[var(--text-muted)]',
  danger: 'text-[var(--text-danger)]',
  warn: 'text-[var(--text-warn)]',
  success: 'text-[var(--text-success)]',
}

/**
 * A line in a list: at least 56px, title, one second line, one thing on the right. `control` and `action` sit beside the row's own button or link, never
 * inside it. Put rows in <Card noPadding> (a div or, with RowList, a ul); the hairline between rows is drawn here.
 */
export function Row({ title, meta, metaTone = 'muted', leading, control, trailing, action, onClick, to, href, chevron, disabled, write = false, label, id, className = '', ...rest }: RowProps) {
  const online = useOnline()
  const offline = write && !online
  const opens = !!(onClick || to || href)
  const showChevron = chevron ?? (opens && !action)
  // Without signal what cannot be done is faded, and the line that says why is not: it is the only explanation there is.
  const faded = offline ? 'opacity-50' : ''
  const body = (
    <>
      {leading && <span className={`flex shrink-0 items-center text-[var(--text-muted)] ${faded}`}>{leading}</span>}
      {/* With something on the right, a name keeps room for its longest word: on a narrow phone the amount goes under it instead. */}
      <span className={`flex-1 ${trailing ? 'min-w-[min(6rem,100%)]' : 'min-w-0'}`}>
        <span className={`block break-words text-body font-medium text-[var(--text-primary)] ${faded}`}>{typeof title === 'string' ? keepHyphenated(title) : title}</span>
        {meta && <span className={`block break-words text-pretty text-meta ${TONE[metaTone]}`}>{typeof meta === 'string' ? <MetaText text={meta} /> : meta}</span>}
      </span>
      {trailing && <span className="ml-auto shrink-0 text-right text-body font-medium tabular-nums text-[var(--text-primary)]">{trailing}</span>}
      {showChevron && <Icon name="forward" size={20} className="text-[var(--text-muted)]" />}
    </>
  )
  // With a button of its own on the right, the row keeps room for its words: at large text the button goes under them instead of squeezing them.
  const inner = `flex min-h-14 ${action ? 'min-w-[min(6rem,70%)]' : 'min-w-0'} flex-1 items-center gap-3 py-3 ${trailing ? 'flex-wrap' : ''} text-left ${control ? '' : 'pl-4'} ${action ? '' : 'pr-4'}`
  const target = `${inner} focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--action)] ${opens ? 'hover:bg-[var(--surface-sunken)]' : ''} disabled:cursor-not-allowed disabled:opacity-50 aria-disabled:cursor-not-allowed`
  const aria = { 'aria-label': label, 'aria-expanded': rest['aria-expanded'], 'aria-haspopup': rest['aria-haspopup'] }
  return (
    <div id={id} data-row="" data-testid={rest['data-testid']} className={`row-line flex flex-wrap items-center ${className}`.trim()}>
      {control && <span className="flex shrink-0 items-center px-2">{control}</span>}
      {to ? (
        <Link to={to} className={target} {...aria}>
          {body}
        </Link>
      ) : href ? (
        <a href={href} className={target} {...aria}>
          {body}
        </a>
      ) : onClick ? (
        <button type="button" onClick={offline ? undefined : onClick} disabled={disabled} data-write={write ? '' : undefined} aria-disabled={offline || undefined} className={target} {...aria}>
          {body}
        </button>
      ) : (
        <div className={inner}>{body}</div>
      )}
      {action && <span className="ml-auto flex max-w-full shrink-0 items-center pl-2 pr-2">{action}</span>}
    </div>
  )
}
