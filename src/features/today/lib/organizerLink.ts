import { externalHostLabel, safeExternalUrl } from '../../../lib/externalLink'

export { safeExternalUrl, externalHostLabel } from '../../../lib/externalLink'

/** "Organizer's link: booking.com", or null when the URL is unusable. */
export function organizerLinkLabel(raw: string | null | undefined): string | null {
  const host = externalHostLabel(raw)
  return host ? `Organiser's link: ${host}` : null
}

/** The organiser's full-cost link as it may be drawn. It belongs to the reply-tracking settings: kept on the trip when tracking is off, but not shown. */
export function fullCostLink(trip: { confirmation_enabled?: boolean | null; full_cost_link?: string | null }): { href: string; host: string } | null {
  if (trip.confirmation_enabled !== true) return null
  const href = safeExternalUrl(trip.full_cost_link)
  const host = href ? externalHostLabel(trip.full_cost_link) : null
  return href && host ? { href, host } : null
}
