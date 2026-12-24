import { Button, Icon } from '../../../components/ui'
import type { CompanionSuggestion } from '../lib/companions'
import { readableTitle } from '../../../lib/readableTitle'

export interface CompanionSuggestionCardProps {
  suggestion: CompanionSuggestion
  onAccept: (suggestion: CompanionSuggestion) => void
  onDismiss: (suggestion: CompanionSuggestion) => void
}

/**
 * Something the bookings suggest is missing (a transfer, a check-in, a check-out), as one row of the "needs placing" card. "Add it" opens the event
 * form filled in; "Dismiss" puts the suggestion away for good on this device (companions.ts).
 */
export function CompanionSuggestionCard({ suggestion, onAccept, onDismiss }: CompanionSuggestionCardProps) {
  const title = readableTitle(suggestion.title).text
  return (
    <div data-row="" className="row-line flex items-start gap-3 px-4 pb-1 pt-3">
      <span className="flex shrink-0 items-center text-[var(--text-muted)]">
        <Icon name={suggestion.kind === 'suggest_transfer' ? 'bus' : 'bed'} />
      </span>
      <div className="min-w-0 flex-1">
        <p className="break-words text-body font-medium text-[var(--text-primary)]">{title}</p>
        <p className="break-words text-pretty text-meta text-[var(--text-muted)]">{suggestion.description}</p>
        {/* Pulled left by a button's padding, so the words start level with the title. */}
        <div className="mt-2 flex flex-wrap gap-2">
          <Button write variant="secondary" size="sm" aria-label={`Add it: ${title}`} aria-haspopup="dialog" onClick={() => onAccept(suggestion)}>
            Add it
          </Button>
          <Button variant="quiet" size="sm" aria-label={`Dismiss: ${title}`} onClick={() => onDismiss(suggestion)}>
            Dismiss
          </Button>
        </div>
      </div>
    </div>
  )
}
