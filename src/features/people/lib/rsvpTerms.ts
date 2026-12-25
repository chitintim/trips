/** What "I'm in" says under its own name, before anything is tapped. */
export const IM_IN_MEANS =
  "The organiser will book for you, and some of it is non-refundable. You're responsible for your share of those costs, even if you drop out later."

export const BOOKED_COSTS_STAND = 'Costs already booked for you still stand. You stay responsible for your share unless the organiser can cancel or someone takes your place.'

/** What saying "I'm in" commits a person to, in the reply sheet and on the assistant's reply card. The one term that holds once something is booked, or the organiser has written what "I'm in" commits to. */
export const SHARE_STANDS = "You stay responsible for your share of what's booked for you, even if you drop out."

/** Under a reply-by date on a trip with a limit on places. */
export const LATE_REPLY_NOTE = "You can still reply after that, but we can't hold a place for you."
export const LATE_REPLY_NOTE_ORGANISER = "Replies are still taken after that, but places aren't held for late ones."

/** The line under a reply-by day: only while there is a place to hold, and never to somebody who holds one. */
export function lateReplyNote({ confirmed, organiser, free }: { confirmed: boolean; organiser: boolean; /** Places nobody has; null = no limit. */ free: number | null }): string | null {
  if (free === null || free <= 0) return null
  if (!confirmed) return LATE_REPLY_NOTE
  return organiser ? LATE_REPLY_NOTE_ORGANISER : null
}

export const NOTE_IS_SHARED = 'Everyone on the trip can see this.'
