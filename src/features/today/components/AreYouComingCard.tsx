import { Button, Card } from '../../../components/ui'
import type { RsvpAnswer } from '../../people/lib/rsvpAnswers'
import { RSVP_BUTTON_LABELS, RSVP_PROMPT } from '../../people/lib/rsvpLabels'
import { replyByLine } from '../../people/lib/peopleWords'
import { lateReplyNote } from '../../people/lib/rsvpTerms'
import { useNow, type TripZoneSource } from '../../../lib/time'

export interface AreYouComingCardProps {
  tripName: string
  /** The trip's reply-by value, if it has one. */
  deadline: string | null
  /** For the trip's clock: the reply-by day ends at midnight there. */
  trip?: TripZoneSource | null
  /** The reply-by day has passed but replies are still open. */
  late: boolean
  /** "3 of 8 places taken", when the trip has a limit. */
  places?: string
  /** Places nobody has; null = no limit. */
  free: number | null
  /** "You said 24–31 Jan works for you.": their answer to the question that decided the dates. */
  youSaid?: string | null
  /** Opens the answer sheet with this answer chosen. */
  onAnswer: (answer: RsvpAnswer) => void
}

/** The first thing on Today for someone who has not said whether they are coming: the question and its three answers. */
export function AreYouComingCard({ deadline, trip, late, places, free, youSaid, onAnswer }: AreYouComingCardProps) {
  const now = useNow()
  // A passed reply-by day has its own sentence: "Replies closed" beside it would say the opposite.
  const replyBy = late ? null : replyByLine(deadline, trip ?? {}, now)
  // Only somebody who has not answered is asked.
  const lateNote = replyBy?.text.startsWith('Reply by') ? lateReplyNote({ confirmed: false, organiser: false, free }) : null
  return (
    <Card data-testid="are-you-coming-card">
      <div className="space-y-3">
        <div className="space-y-1">
          {youSaid && <p className="text-body font-medium text-[var(--text-primary)]">{youSaid}</p>}
          <h2 className="text-title text-[var(--text-primary)]">{RSVP_PROMPT}</h2>
          {late && <p className="text-body text-[var(--text-secondary)]">You can still reply, even though the reply-by day has gone.</p>}
          <p className="text-body text-[var(--text-secondary)]">Your reply helps the organiser plan.</p>
          {replyBy && <p className={`text-meta font-medium ${replyBy.tone === 'warn' ? 'text-[var(--text-warn)]' : 'text-[var(--text-muted)]'}`}>{replyBy.text}</p>}
          {places && <p className="text-meta text-[var(--text-muted)]">{places}</p>}
          {lateNote && <p className="text-meta text-[var(--text-muted)]">{lateNote}</p>}
        </div>
        <Button write fullWidth onClick={() => onAnswer('in')}>
          {RSVP_BUTTON_LABELS.in}
        </Button>
        {/* Side by side where both fit; at large text one under the other, whole. */}
        <div className="flex flex-wrap gap-3">
          <Button write className="min-w-[min(7rem,100%)] flex-1" variant="secondary" onClick={() => onAnswer('cant-say-yet')}>
            {RSVP_BUTTON_LABELS['cant-say-yet']}
          </Button>
          <Button write className="min-w-[min(7rem,100%)] flex-1" variant="secondary" onClick={() => onAnswer('out')}>
            {RSVP_BUTTON_LABELS.out}
          </Button>
        </div>
      </div>
    </Card>
  )
}
