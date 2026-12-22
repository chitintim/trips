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

/** First-run card at the very top of Today for someone who has not said whether they are coming: the three answers, nothing else. */
export function AreYouComingCard({ tripName, deadline, trip, late, onAnswer }: AreYouComingCardProps) {
  return (
    <Card data-testid="are-you-coming-card">
      <Card.Content className="space-y-3">
        <div>
          <h2 className="text-lg font-semibold text-[var(--text-primary)]">{RSVP_PROMPT}</h2>
          <p className="text-sm text-[var(--text-secondary)] mt-0.5">
            {late ? `The reply-by day for ${tripName} has passed, but you can still tell the group.` : `Tell the group if you're coming to ${tripName}. It helps the organiser plan.`}
          </p>
          {deadline && (
            <div className="flex items-center gap-2 mt-1">
              <span className="text-sm text-[var(--text-secondary)]">Reply by</span>
              <Deadline date={replyByEnd(deadline, trip) ?? deadline} kind="deadline" size="sm" />
            </div>
          )}
        </div>
        <div className="grid gap-2 sm:grid-cols-3">
          <Button fullWidth onClick={() => onAnswer('in')}>
            {RSVP_BUTTON_LABELS.in}
          </Button>
          <Button fullWidth variant="secondary" onClick={() => onAnswer('cant-say-yet')}>
            {RSVP_BUTTON_LABELS['cant-say-yet']}
          </Button>
          <Button fullWidth variant="outline" onClick={() => onAnswer('out')}>
            {RSVP_BUTTON_LABELS.out}
          </Button>
        </div>
      </Card.Content>
    </Card>
  )
}
