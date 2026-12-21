/**
 * What the confirmation-settings sheet writes to the trip (W4-A, PPL-5). Switching reply tracking OFF only flips the switch (and the rough cost, which is
 * independent): the capacity, reply-by date, message and link are KEPT, so switching it back on does not make an organiser type them all again.
 */
export interface SettingsPatchInput {
  confirmationEnabled: boolean
  confirmationMessage: string
  fullCostLink: string
  capacityLimit: string
  /** A date as typed (YYYY-MM-DD) or ''. */
  confirmationDeadlineIso: string | null
  roughCost: number
  currency: string
}

export function confirmationSettingsPatch(v: SettingsPatchInput): Record<string, unknown> {
  const cost = {
    estimated_accommodation_cost: v.roughCost > 0 ? v.roughCost : null,
    accommodation_cost_currency: v.roughCost > 0 ? v.currency : null,
  }
  if (!v.confirmationEnabled) return { confirmation_enabled: false, ...cost }
  return {
    confirmation_enabled: true,
    confirmation_message: v.confirmationMessage.trim(),
    ...cost,
    full_cost_link: v.fullCostLink.trim() ? v.fullCostLink.trim() : null,
    capacity_limit: v.capacityLimit ? parseInt(v.capacityLimit, 10) : null,
    confirmation_deadline: v.confirmationDeadlineIso,
  }
}

/** The question asked when tracking is switched off while people are on the waitlist, or null when nobody is. */
export function waitlistOnTrackingOffQuestion(waitlistedCount: number): string | null {
  if (waitlistedCount <= 0) return null
  return `Move ${waitlistedCount} ${waitlistedCount === 1 ? 'person' : 'people'} on the waitlist to "No reply yet"?`
}
