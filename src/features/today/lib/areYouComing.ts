import type { RsvpStanding } from '../../people/lib/rsvpStanding'

/**
 * The first-run "Are you coming?" card at the top of Today (UX-17 / UX-CODE-27). It is for people who have NOT answered yet, and it follows the same
 * rule as everything else that asks (rsvpStanding): someone who is down as not sure is not asked again, and nobody is asked once the trip is full,
 * a freed place is held for the waitlist, or replies have closed. Those people get the calm line lower down instead.
 */
export interface AreYouComingInput {
  trackingOn: boolean
  /** The signed-in person's own row on the trip; null when they are not on it. */
  me: { active?: boolean | null; confirmation_status?: string | null } | null
  standing: RsvpStanding | null
}

export type AreYouComingModel = { show: false } | { show: true; late: boolean }

export function areYouComing({ trackingOn, me, standing }: AreYouComingInput): AreYouComingModel {
  if (!trackingOn || !me || me.active === false || !standing) return { show: false }
  const status = me.confirmation_status ?? 'pending'
  if (status !== 'pending') return { show: false }
  if (standing.kind === 'open') return { show: true, late: false }
  if (standing.kind === 'late') return { show: true, late: true }
  return { show: false }
}
