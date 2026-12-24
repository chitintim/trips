import { Button, Card, Skeleton } from '../../../components/ui'
import type { NextThing } from '../lib/whereYouStand'
import { isOwnTodo } from '../lib/todoRows'
import { LateMeta } from '../../actions/components/LateMeta'

export interface WhereYouStandCardProps {
  /** Line 1, from standingLine; null when there is nothing to say. */
  standing: string | null
  /** A quiet line under it: an offer that has ended. */
  note?: string | null
  /** Null while the to-dos load or when they could not be read: then only line 1 is said. An offer is known without them. */
  next: NextThing | null
  loading: boolean
  /** Whether this card's button is the page's one filled button. */
  filled: boolean
  /** Archived or gone: nothing can be written. */
  readOnly?: boolean
  onAct: (next: NextThing) => void
  onDeclineOffer: () => void
}

const MONEY_STEPS: ReadonlyArray<NextThing['kind']> = ['confirm', 'respond', 'pay', 'claim']

/** The first card on a live trip: how you stand, and the one thing to do next. */
export function WhereYouStandCard({ standing, note, next, loading, filled, readOnly = false, onAct, onDeclineOffer }: WhereYouStandCardProps) {
  if (!standing && !next && !loading && !note) return null
  const variant = filled ? 'primary' : 'secondary'
  // A payment, a receipt or a debt is a card of its own under how you stand (142 section 6.1 row 7).
  const moneyStep = !!next && MONEY_STEPS.includes(next.kind) && !!(standing || note)
  const top = (standing || note) && (
    <div className="space-y-1">
      {standing && (
        <h2 tabIndex={-1} className="break-words text-heading text-[var(--text-primary)]">
          {standing}
        </h2>
      )}
      {note && <p className="text-meta text-[var(--text-muted)]">{note}</p>}
    </div>
  )
  const lined = !!top && !moneyStep
  const step = (
    <>
      {!next && loading && <Skeleton variant="text" lines={2} />}
      {next && (next.title || next.meta) && (
        <div className={lined ? 'inset-line space-y-1 pt-3' : 'space-y-1'}>
          {next.title &&
            (moneyStep ? (
              <h2 tabIndex={-1} className="break-words text-heading text-[var(--text-primary)]">
                {next.title}
              </h2>
            ) : (
              <p className="break-words text-body font-semibold text-[var(--text-primary)]">{next.title}</p>
            ))}
          {next.meta && (
            <p className="break-words text-meta text-[var(--text-muted)]">{next.overdue ? <LateMeta text={next.meta} own={isOwnTodo({ subtitle: next.meta })} /> : next.meta}</p>
          )}
        </div>
      )}
      {next?.kind === 'offer' && !readOnly && (
        <div className="flex flex-wrap gap-3">
          <Button write className="flex-1" variant={variant} onClick={() => onAct(next)}>
            Take the place
          </Button>
          <Button write variant="quiet" className="shrink-0" onClick={onDeclineOffer}>
            No thanks
          </Button>
        </div>
      )}
      {next && next.kind !== 'offer' && next.button && !readOnly && (
        <Button write={!!next.tick || next.kind === 'questions'} fullWidth variant={variant} onClick={() => onAct(next)}>
          {next.button}
        </Button>
      )}
    </>
  )
  return (
    <section aria-label="Where you stand" data-testid="where-you-stand" data-next={next?.kind} data-todo-count={next?.ids.filter((id) => !id.startsWith('cancel:')).length ?? 0} className="space-y-3">
      {moneyStep && (
        <Card>
          {top}
        </Card>
      )}
      <Card>
        <div className="space-y-3">
          {!moneyStep && top}
          {step}
        </div>
      </Card>
    </section>
  )
}
