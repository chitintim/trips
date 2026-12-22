import { Button, Card, Deadline } from '../../../components/ui'
import type { RsvpAnswer } from '../../people/lib/rsvpAnswers'
import { RSVP_BUTTON_LABELS, RSVP_PROMPT } from '../../people/lib/rsvpLabels'
import { replyByEnd } from '../../people/lib/replyBy'
import type { TripZoneSource } from '../../../lib/time'

export interface AreYouComingCardProps {
  tripName: string
  /** The trip's reply-by value, if it has one. */
  deadline: string | null
  /** For the trip's clock: the reply-by day ends at midnight there. */
  trip?: TripZoneSource | null
  /** The reply-by day has passed but replies are still open. */
  late: boolean
  /** Opens the answer sheet with this answer chosen. */
  onAnswer: (answer: RsvpAnswer) => void
}

/** The first thing on Today for someone who has not said whether they are coming: the question and its three answers. */
export function AreYouComingCard({ tripName, deadline, trip, late, onAnswer }: AreYouComingCardProps) {
  return (
    <Card data-testid="are-you-coming-card">
      <div className="space-y-3">
        <div className="space-y-1">
          <h2 className="text-title text-[var(--text-primary)]">{RSVP_PROMPT}</h2>
          {late && <p className="text-body text-[var(--text-secondary)]">The reply-by day for {tripName} has passed, but you can still tell the group.</p>}
          {deadline && (
            <p className="flex flex-wrap items-center gap-2 text-body text-[var(--text-primary)]">
              <span>Reply by</span>
              <Deadline date={replyByEnd(deadline, trip) ?? deadline} kind="deadline" size="sm" />
            </p>
          )}
        </div>
        <Button fullWidth onClick={() => onAnswer('in')}>
          {RSVP_BUTTON_LABELS.in}
        </Button>
        <div className="flex gap-3">
          <Button fullWidth variant="secondary" onClick={() => onAnswer('cant-say-yet')}>
            {RSVP_BUTTON_LABELS['cant-say-yet']}
          </Button>
          <Button fullWidth variant="secondary" onClick={() => onAnswer('out')}>
            {RSVP_BUTTON_LABELS.out}
          </Button>
        </div>
      </div>
    </Card>
  )
}
