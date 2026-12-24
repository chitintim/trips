import { useId, useState, type ReactNode } from 'react'
import { Link, type To } from 'react-router-dom'
import { Icon } from '../Icon'
import { useCanWrite } from '../../../lib/useCanWrite'
import type { Blocked } from '../blocked'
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
  /** The row saves something, or opens the form that does: blocked by itself while nothing can be saved (see Button). */
  write?: boolean
  /** Why it cannot work: grey, the reason as the second line, no chevron, `aria-disabled`. */
  blocked?: Blocked | null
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
export function Row({ title, meta, metaTone = 'muted', leading, control, trailing, action, onClick, to, href, chevron, disabled, write = false, blocked: given, label, id, className = '', ...rest }: RowProps) {
  const cannot = useCanWrite()
  const block = write && cannot ? { text: cannot.text, icon: cannot.why === 'offline' ? ('offline' as const) : ('blocked' as const) } : given ? { text: given.text, icon: 'blocked' as const } : null
  const [tapped, setTapped] = useState(0)
  if (!block && tapped) setTapped(0)
  const reasonId = useId()
  const opens = !!(onClick || to || href)
  const showChevron = !block && (chevron ?? (opens && !action))
  // Grey ink, never faded: the reason under the title is the only explanation there is, at full strength.
  const ink = block ? 'text-[var(--text-secondary)]' : 'text-[var(--text-primary)]'
  const body = (
    <>
      {/* The icon and the words wrap between themselves: in a narrow row at large text the words take a whole line under the icon rather than break
          in two. No container query: WebKit lays out mid-change for one, and a sheet loses its scroll place. */}
      <span className={`flex flex-1 flex-wrap items-center gap-x-[12px] gap-y-1 ${trailing ? 'min-w-[min(6rem,100%)]' : 'min-w-0'}`}>
        {leading && <span className={`flex shrink-0 items-center ${block ? 'text-[var(--text-secondary)]' : 'text-[var(--text-muted)]'}`}>{leading}</span>}
        {/* With something on the right, a name keeps room for its longest word: on a narrow phone the amount goes under it instead. */}
        <span className="min-w-[min(6rem,100%)] flex-1">
          <span className={`block break-words text-body font-medium ${ink}`}>{typeof title === 'string' ? keepHyphenated(title) : title}</span>
          {block ? (
            <span id={reasonId} className={`flex items-start gap-1 text-pretty text-meta text-[var(--text-secondary)] ${tapped ? 'font-semibold' : ''}`}>
              <Icon name={block.icon} size={20} />
              {/* A new element on the tap, so that it is read out. */}
              <span key={tapped} role={tapped ? 'alert' : undefined} className="min-w-0 break-words">
                {block.text}
              </span>
            </span>
          ) : (
            meta && <span className={`block break-words text-pretty text-meta ${TONE[metaTone]}`}>{typeof meta === 'string' ? <MetaText text={meta} /> : meta}</span>
          )}
        </span>
      </span>
      {trailing && <span className="ml-auto shrink-0 text-right text-body font-medium tabular-nums text-[var(--text-primary)]">{trailing}</span>}
      {showChevron && <Icon name="forward" size={20} className="text-[var(--text-muted)]" />}
    </>
  )
  // With a button of its own on the right, the row keeps room for its words: at large text the button goes under them instead of squeezing them.
  // Room around the words is in px: it does not grow with the text, the words do.
  const inner = `flex min-h-14 ${action ? 'min-w-[min(6rem,70%)]' : 'min-w-0'} flex-1 items-center gap-[12px] py-3 ${trailing ? 'flex-wrap' : ''} text-left ${control ? '' : 'pl-[16px]'} ${action ? '' : 'pr-[16px]'}`
  const target = `${inner} focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--action)] ${opens ? 'hover:bg-[var(--surface-sunken)]' : ''} disabled:cursor-not-allowed disabled:[&_span]:text-[var(--text-secondary)]`
  const aria = { 'aria-label': label, 'aria-expanded': rest['aria-expanded'], 'aria-haspopup': rest['aria-haspopup'] }
  const writes = write ? '' : undefined
  return (
    <div id={id} data-row="" data-testid={rest['data-testid']} className={`row-line flex flex-wrap items-center ${className}`.trim()}>
      {control && <span className="flex shrink-0 items-center px-2">{control}</span>}
      {block && opens ? (
        // A blocked link is a button too: it goes nowhere, stays focusable and repeats the reason.
        <button type="button" onClick={() => setTapped((n) => n + 1)} aria-disabled data-blocked="" data-write={writes} aria-describedby={reasonId} className={`${target} cursor-not-allowed`} {...aria}>
          {body}
        </button>
      ) : to ? (
        <Link to={to} className={target} {...aria}>
          {body}
        </Link>
      ) : href ? (
        <a href={href} className={target} {...aria}>
          {body}
        </a>
      ) : onClick ? (
        <button type="button" onClick={onClick} disabled={disabled} data-write={writes} className={target} {...aria}>
          {body}
        </button>
      ) : (
        <div className={inner}>{body}</div>
      )}
      {action && <span className="ml-auto flex max-w-full shrink-0 items-center pl-2 pr-2">{action}</span>}
    </div>
  )
}
