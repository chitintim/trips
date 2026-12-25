import { MetaText } from '../../../components/ui/MetaText'
import type { ReactNode } from 'react'
import { Button, Icon } from '../../../components/ui'
import type { CardPhase } from '../lib/confirmFlow'
import type { CardView } from '../actions/types'

export interface ActionCardViewProps {
  view: CardView
  tier: 'tap' | 'review'
  phase: CardPhase
  /** Stale reason, failure or blocked wording, whichever applies to the phase. */
  message: string | null
  doneText: string | null
  /** The params could not be read: no Confirm. */
  invalid: boolean
  showUndo: boolean
  undoing: boolean
  undone: boolean
  onConfirm: () => void
  onDismiss: () => void
  onUndo: () => void
  /** "Ask again" on a stale card: puts the request back in the chat box. */
  onAskAgain?: () => void
  /** A stuck card asks "Did this go through?": these two answer it (without them the old single Dismiss is shown). */
  onWentThrough?: () => void
  onDidNot?: () => void
  /** A question that must be answered before anything is written: it takes the place of the buttons and the status lines. */
  question?: ReactNode
  /** While it cannot be told whether the thing may be offered: the wait (or the failed read), and no button to run it. */
  checking?: ReactNode
  /** The trip is read-only: say why, and offer no button (the database refuses Confirm, Not now and Undo alike). */
  readOnlyReason?: string
  /** Only the newest open card in the sheet has a filled button; older ones are outlined. */
  primary?: boolean
}

const TERMINAL_TEXT: Partial<Record<CardPhase | 'asking', string>> = {
  dismissed: 'Not now. Nothing was changed.',
  expired: 'This suggestion has expired. Ask me again if you still want it.',
  edited: 'You changed this on its own screen instead.',
  working_elsewhere: 'This is already being added (maybe on another device).',
}

/** A failed card cannot be run again, so whatever wording it was given ("Try again", "and try again") loses that advice. */
function withoutRetryWords(message: string | null): string {
  const kept = (message ?? '')
    .split(/(?<=[.!?])\s+/)
    .filter((s) => !/^(please\s+)?try again\b/i.test(s))
    .map((s) => s.replace(/(,|,? and|,? then)\s+(please\s+)?try again\b[^.!?]*/i, ''))
    .join(' ')
    .trim()
  return kept || "That didn't go through."
}

const WARN = 'mt-2 rounded-control bg-[var(--surface-warn-soft)] px-3 py-2 text-body text-[var(--text-warn)]'

/**
 * One suggested action, drawn only from structured data (`view` is built from the action's params and the app's live data,
 * never from anything the model wrote). The change as a sentence; on the review tier, every fact under it; then Not now and
 * the button named for the action. A finished card shrinks to the sentence and how it ended.
 */
export function ActionCardView(props: ActionCardViewProps) {
  // while a question shows, the card draws its facts and the question only
  const open = props.phase === 'proposed' || props.phase === 'stale' || props.phase === 'blocked'
  const p = props.question && !props.readOnlyReason ? { ...props, phase: 'asking' as const } : props.checking && open && !props.readOnlyReason ? { ...props, phase: 'checking' as const } : props
  const live = p.phase === 'proposed' || p.phase === 'running' || p.phase === 'stale' || p.phase === 'blocked' || p.phase === 'actions_off' || p.phase === 'checking'
  const canConfirm = (p.phase === 'proposed' || p.phase === 'blocked') && !p.invalid
  const review = p.tier === 'review'
  const titleIsHeading = review && p.view.titleSaysIt
  const terminal = TERMINAL_TEXT[p.phase]

  if (p.phase === 'done' || terminal) {
    return (
      <div className="flex flex-wrap items-center gap-2 rounded-card border border-[var(--border-default)] px-4 py-2" data-testid="action-card" data-phase={p.phase} data-tier={p.tier}>
        {p.phase === 'done' && <Icon name={p.undone ? 'undo' : 'check'} size={20} className={p.undone ? 'text-[var(--text-muted)]' : 'text-[var(--text-success)]'} />}
        <p className="min-w-0 flex-1 break-words text-body text-[var(--text-primary)]">
          {p.view.line}{' '}
          <span className="text-meta text-[var(--text-muted)]">{terminal ?? (p.undone ? 'Undone' : <MetaText parts={['Done', p.doneText]} />)}</span>
        </p>
        {p.phase === 'done' && p.showUndo && !p.undone && !p.readOnlyReason && (
          <Button size="sm" variant="quiet" isLoading={p.undoing} onClick={p.onUndo}>
            Undo
          </Button>
        )}
      </div>
    )
  }

  return (
    <div
      className={`rounded-card border p-4 ${p.phase === 'failed' ? 'border-[var(--text-danger)]' : 'border-[var(--border-default)]'}`}
      data-testid="action-card"
      data-phase={p.phase}
      data-tier={p.tier}
    >
      {review && (
        <p className={`flex flex-wrap items-center gap-2 break-words font-semibold ${titleIsHeading ? 'text-body text-[var(--text-primary)]' : 'text-meta text-[var(--text-muted)]'}`}>
          {p.view.icon && <Icon name={p.view.icon} size={20} />}
          <span className="min-w-[min(100%,10em)] flex-1">{p.view.title}</span>
        </p>
      )}
      {/* A stuck card must not read as an offer to do it again: its title and facts say what it was. */}
      {!(review && p.phase === 'stuck') && !titleIsHeading && (
        <p className="flex items-start gap-2 break-words text-body font-semibold text-[var(--text-primary)]">
          {!review && p.view.icon && <Icon name={p.view.icon} />}
          <span className="min-w-0 flex-1">{p.view.line}</span>
        </p>
      )}

      {review && (
        <>
          <dl className="mt-2 space-y-1 text-body">
            {p.view.rows.map((r) => (
              <div key={r.label} className="break-words">
                <dt className="mr-2 inline text-[var(--text-muted)]">{r.label}</dt>
                <dd className="inline text-[var(--text-primary)]">
                  {r.quoted && r.value ? <q>{r.value}</q> : r.value}
                  {r.from && <span className="ml-1 text-meta text-[var(--text-muted)]">({r.from})</span>}
                  {r.lines && (
                    <ul className="pl-4">
                      {r.lines.map((l, i) => (
                        <li key={i}>{l}</li>
                      ))}
                    </ul>
                  )}
                </dd>
              </div>
            ))}
          </dl>
          {(p.view.warnings ?? []).map((w) => (
            <p key={w} role="note" data-testid="card-warning" className={`${WARN} font-medium`}>
              {w}
            </p>
          ))}
          {p.view.notes.map((n) => (
            <p key={n} className="mt-2 text-body text-[var(--text-secondary)]">
              {n}
            </p>
          ))}
        </>
      )}

      {p.phase === 'asking' && <div className="mt-3">{p.question}</div>}
      {p.phase === 'checking' && <div className="mt-2">{p.checking}</div>}
      {live && p.readOnlyReason && (
        <p role="status" className="mt-2 text-body text-[var(--text-secondary)]">
          {p.readOnlyReason}
        </p>
      )}
      {!p.readOnlyReason && p.phase === 'stale' && p.message && (
        <p role="status" className={WARN}>
          This changed: {p.message}
        </p>
      )}
      {(p.phase === 'blocked' || p.phase === 'actions_off') && p.message && (
        <p role="alert" className="mt-2 text-body text-[var(--text-danger)]">
          {p.message}
        </p>
      )}
      {p.phase === 'failed' && (
        <p role="alert" className="mt-2 text-body text-[var(--text-danger)]">
          {withoutRetryWords(p.message)}
        </p>
      )}
      {!p.readOnlyReason && p.phase === 'failed' && p.onAskAgain && (
        // A failed action is never run twice: this puts the request back in the message box for the person to send.
        <div className="mt-3 flex justify-end">
          <Button size="md" variant="secondary" onClick={p.onAskAgain}>
            Ask again
          </Button>
        </div>
      )}
      {p.invalid && live && <p className="mt-2 text-body text-[var(--text-muted)]">I can't show this suggestion properly, so it can't be run from here.</p>}
      {p.phase === 'stuck' && (
        <div className="mt-2">
          <p role="alert" className="text-body text-[var(--text-warn)]">
            {p.message}
          </p>
          {p.onWentThrough && p.onDidNot ? (
            <div className="mt-2 flex flex-wrap gap-2">
              <Button size="md" variant="secondary" onClick={p.onWentThrough}>
                It went through
              </Button>
              <Button size="md" variant="quiet" onClick={p.onDidNot}>
                It didn't
              </Button>
            </div>
          ) : (
            <Button size="md" variant="secondary" className="mt-2" onClick={p.onDismiss}>
              Dismiss
            </Button>
          )}
        </div>
      )}

      {!p.readOnlyReason && live && (
        <div className="mt-3 flex flex-wrap justify-end gap-2">
          {p.phase === 'stale' && p.onAskAgain && (
            <Button size="md" variant="quiet" onClick={p.onAskAgain}>
              Ask again
            </Button>
          )}
          <Button size="md" variant="secondary" disabled={p.phase === 'running'} onClick={p.onDismiss}>
            Not now
          </Button>
          {p.phase !== 'actions_off' && p.phase !== 'checking' && (
            <Button size="md" variant={(p.primary ?? true) ? 'primary' : 'secondary'} disabled={!canConfirm} isLoading={p.phase === 'running'} onClick={p.onConfirm}>
              {p.view.confirmLabel}
            </Button>
          )}
        </div>
      )}
    </div>
  )
}
