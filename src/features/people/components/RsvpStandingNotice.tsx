import { Button } from '../../../components/ui'
import type { RsvpAnswer } from '../lib/rsvpAnswers'
import { rsvpStandingLine, type RsvpStanding } from '../lib/rsvpStanding'
import { standingReplacesAnswerButton } from '../lib/peopleSummary'
import { STILL_COMING_LABEL, OUT_LABEL } from '../lib/replyBy'

export interface RsvpStandingNoticeProps {
  standing: RsvpStanding
  tripName: string
  /** Opens the RSVP sheet with this answer preselected. */
  onAnswer: (answer: RsvpAnswer) => void
}

/**
 * The calm explanation shown instead of "Update my answer" when you are down
 * as not sure (or never replied) and the trip is full or replies have closed.
 * Nothing is asked of you; the buttons are there if you want to say something.
 * Returns null when the standing has no such line.
 */
export function RsvpStandingNotice({ standing, tripName, onAnswer }: RsvpStandingNoticeProps) {
  const line = rsvpStandingLine(standing, tripName)
  if (!line) return null
  // A freed place goes to the waitlist first, so "I'd still like to come" would jump the queue.
  const canJoin = !standing.placeHeld
  // On a full trip, say what can still be done and what "not sure" does not do. ("closed" already says it in its own line.)
  const maybe = standing.status === 'interested' || standing.status === 'conditional'
  const join =
    standing.kind === 'no_place' && canJoin && !standing.underway
      ? `${maybe ? 'Being not sure doesn\'t hold a place.' : 'You haven\'t replied.'} To queue for one, tap "${STILL_COMING_LABEL}" and join the waitlist.`
      : null
  // With something offered below, the line must not also say there is nothing to do.
  const full = `${tripName} is full${standing.repliesClosed ? ' and replies have closed' : ''}.`
  const text = join ? (maybe ? `${full} You're down as not sure.` : full) : line.text
  return (
    <div className="space-y-3 rounded-[var(--radius-md)] bg-[var(--surface-sunken)] p-3" data-rsvp-standing={standing.kind}>
      <div className="space-y-1">
        <p className="text-sm text-[var(--text-primary)]">{text}</p>
        {join && <p className="text-sm text-[var(--text-primary)]">{join}</p>}
        {line.detail && <p className="text-sm text-[var(--text-secondary)]">{line.detail}</p>}
      </div>
      {standingReplacesAnswerButton(standing) && (
        <div className="flex flex-col gap-2 sm:flex-row">
          {canJoin && (
            <Button variant="secondary" fullWidth onClick={() => onAnswer('in')}>
              {STILL_COMING_LABEL}
            </Button>
          )}
          <Button variant="outline" fullWidth onClick={() => onAnswer('out')}>
            {OUT_LABEL}
          </Button>
        </div>
      )}
    </div>
  )
}
