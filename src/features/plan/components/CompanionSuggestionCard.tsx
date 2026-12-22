import { Icon, IconButton, Row } from '../../../components/ui'
import type { CompanionSuggestion } from '../lib/companions'
import { readableTitle } from '../../../lib/readableTitle'

export interface CompanionSuggestionCardProps {
  suggestion: CompanionSuggestion
  onAccept: (suggestion: CompanionSuggestion) => void
  onDismiss: (suggestion: CompanionSuggestion) => void
}

/**
 * Something the bookings suggest is missing (a transfer, a check-in, a check-out), as one row of the "needs placing" card. A tap opens the event
 * form filled in; the X puts the suggestion away for good on this device (companions.ts).
 */
export function CompanionSuggestionCard({ suggestion, onAccept, onDismiss }: CompanionSuggestionCardProps) {
  return (
    <Row
      leading={<Icon name={suggestion.kind === 'suggest_transfer' ? 'bus' : 'bed'} />}
      title={readableTitle(suggestion.title).text}
      meta={suggestion.description}
      aria-haspopup="dialog"
      onClick={() => onAccept(suggestion)}
      action={<IconButton icon="close" label={`Dismiss: ${readableTitle(suggestion.title).text}`} onClick={() => onDismiss(suggestion)} />}
    />
  )
}
