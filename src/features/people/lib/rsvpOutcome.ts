import { rsvpStatusWords } from './rsvpStanding'

export interface RsvpOutcomeToast {
  type: 'success' | 'info'
  message: string
  description?: string
}

/**
 * What to tell someone after they answer "Are you coming?", from what the database STORED (read back after the write), never from what the screen guessed.
 * `stored` is null when the read-back failed; then the plain "Answer saved" is all we can honestly say.
 */
export function rsvpOutcomeToast(requested: string, stored: string | null | undefined, wasOnWaitlist: boolean): RsvpOutcomeToast {
  if (!stored) return { type: 'success', message: 'Answer saved' }
  if (requested === 'confirmed') {
    if (stored === 'confirmed') return { type: 'success', message: "You're in", description: 'Your place is saved.' }
    if (stored === 'waitlist') {
      return wasOnWaitlist
        ? { type: 'info', message: "You're still on the waitlist", description: 'A place goes to the first in line, or to whoever an organiser offers it to. We’ll tell you if one is offered to you.' }
        : { type: 'info', message: "You're on the waitlist", description: 'The trip is full, so you were added to the waitlist instead. If a place comes free and is offered to you, you’ll have 48 hours to take it.' }
    }
  }
  if (stored !== requested) return { type: 'info', message: `Saved as: ${rsvpStatusWords(stored)}` }
  return { type: 'success', message: 'Answer saved' }
}
