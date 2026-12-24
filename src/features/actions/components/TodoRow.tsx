import { Button, Icon, Row, TickCircle } from '../../../components/ui'
import type { ParticipantWithUser } from '../../../lib/queries/useTrip'
import { claimLabel, claimedByLabel, doneCountLabel, leftLabel, NO_LONGER_NEEDED, WHO_EVERYONE } from '../lib/todoLabels'
import { canClaim, canTick, dueChip, isHeldForViewer, isTickOnBehalf, rowDomId, whoIsLeft } from '../lib/todoModel'
import type { TodoView, Viewer } from '../lib/todoModel'
import { firstNameIn, shownTitle, tickLabel } from '../lib/todoText'
import { LateMeta } from './LateMeta'
import { WholeParts } from './WholeParts'

export interface TodoRowProps {
  view: TodoView
  participants: ParticipantWithUser[]
  viewer: Viewer
  /** The viewer's own to-dos wait for their reply: those are not called overdue. */
  holding?: boolean | 'everyone'
  /** This row has a write in flight: its controls are disabled (other rows stay live). */
  busy?: boolean
  onTick: (done: boolean) => void
  onClaim: () => void
  /** Opens the to-do: notes, who is left, edit, give back, delete. */
  onOpen: () => void
}

/**
 * The one to-do row for BOTH tables: tick circle, title, one line saying who and when. An up-for-grabs one has "I'll do it" / "I'll bring it" beside it.
 */
export function TodoRow({ view, participants, viewer, holding = false, busy = false, onTick, onClaim, onOpen }: TodoRowProps) {
  const tickable = canTick(view, viewer)
  const checked = view.mode === 'everyone' ? view.doneForViewer : view.done
  const chip = dueChip(view, viewer.finished, viewer.today, isHeldForViewer(view, viewer, holding))
  const isMine = !!viewer.userId && view.assigneeId === viewer.userId
  const name = firstNameIn(participants, view.assigneeId)

  const who =
    view.mode === 'everyone'
      ? `${WHO_EVERYONE} · ${doneCountLabel(view.doneIds.length, view.total)}`
      : view.mode === 'anyone' && !view.assigneeId
        ? view.isBring
          ? 'Anyone can bring it'
          : 'Anyone'
        : view.mode === 'anyone' || view.isBring
          ? view.done
            ? isMine
              ? 'You did it'
              : `${name ?? 'Someone'} did it`
            : claimedByLabel(name, isMine, view.isBring)
          : `${isMine ? 'You' : (name ?? 'Someone')}${view.done ? ' · done' : ''}`
  const meta = view.noLongerNeeded ? (
    NO_LONGER_NEEDED
  ) : chip?.tone === 'overdue' ? (
    <LateMeta text={`${who} · ${chip.label}`} own={view.mode !== 'everyone' && isMine} />
  ) : chip ? (
    <WholeParts text={`${who} · ${chip.label}`} />
  ) : (
    who
  )
  const left = leftLabel(whoIsLeft(view, holding === true).map((id) => firstNameIn(participants, id) ?? 'Someone'), viewer.isOrganizer)

  return (
    <Row
      id={rowDomId(view)}
      // Large text: the words go under the tick circle rather than break (142 section 4.3).
      className="[&>button]:!min-w-[min(8em,100%)] [&>div]:!min-w-[min(8em,100%)]"
      title={<span className={view.done ? 'text-[var(--text-muted)] line-through' : undefined}>{shownTitle(view.title)}</span>}
      meta={
        left ? (
          <>
            <span className="block">{meta}</span>
            <span className="block text-pretty text-[var(--text-muted)]">{left}</span>
          </>
        ) : (
          meta
        )
      }
      metaTone={chip?.tone === 'soon' ? 'warn' : 'muted'}
      control={
        tickable ? (
          <TickCircle checked={checked} disabled={busy} onChange={onTick} label={tickLabel(view, checked, isTickOnBehalf(view, viewer) ? name : null)} />
        ) : (
          <span className="flex h-11 w-11 items-center justify-center text-[var(--text-muted)]">
            <Icon name={checked || view.done ? 'done' : view.isBring ? 'bring' : 'todos'} />
          </span>
        )
      }
      action={
        canClaim(view, viewer) ? (
          // The row's action sits 8px from the edge, for icons; a button with words lines up with the rest at 16px.
          <span className="mr-2">
            <Button write variant="secondary" size="sm" onClick={onClaim} disabled={busy}>
              {claimLabel(view.isBring)}
            </Button>
          </span>
        ) : undefined
      }
      onClick={onOpen}
    />
  )
}
