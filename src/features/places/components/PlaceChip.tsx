import { Icon } from '../../../components/ui'
import { safeExternalUrl } from '../../../lib/externalLink'
import type { Tables } from '../../../types/database.types'

export type PlaceLike = Pick<Tables<'places'>, 'name' | 'lat' | 'lng' | 'google_place_url' | 'google_maps_link'>

/**
 * Deep link to the place's Google Maps page. Prefers a stored place-page
 * URL (from link-parse), otherwise falls back to coordinates, otherwise a
 * name-only search — so this always works even for name-only places.
 */
export function googleMapsPlaceUrl(place: PlaceLike): string {
  // Only http(s) is ever drawn as a link, whatever was stored.
  const stored = safeExternalUrl(place.google_place_url) ?? safeExternalUrl(place.google_maps_link)
  if (stored) return stored
  if (place.lat != null && place.lng != null) {
    return `https://www.google.com/maps/search/?api=1&query=${place.lat},${place.lng}`
  }
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place.name)}`
}

/**
 * Deep link that opens turn-by-turn directions from the user's current
 * location to this place. Works with just a name too (destination= accepts
 * a search string, not only coordinates), per the spec.
 */
export function googleMapsDirectionsUrl(place: PlaceLike): string {
  const destination = place.lat != null && place.lng != null ? `${place.lat},${place.lng}` : place.name
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(destination)}`
}

export interface PlaceChipProps {
  place: PlaceLike
  /** Compact: icon-only links (for tight rows). Default shows text labels. */
  compact?: boolean
  className?: string
}

const LINK =
  'inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-control px-2 text-body font-medium text-[var(--text-action)] hover:bg-[var(--action-soft)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--action)]'

/**
 * A place's name with two links: its Google Maps page, and directions from where the person is. Both work with only a name (no
 * coordinates), by falling back to Google's search and destination queries.
 */
export function PlaceChip({ place, compact = false, className = '' }: PlaceChipProps) {
  const hasCoords = place.lat != null && place.lng != null

  return (
    <span className={`inline-flex max-w-full flex-wrap items-center gap-x-2 ${className}`.trim()}>
      <span className="inline-flex min-w-0 items-center gap-2 text-body text-[var(--text-primary)]">
        <Icon name="pin" size={20} className="text-[var(--text-muted)]" />
        <span className="min-w-0 break-words">{place.name}</span>
        {!hasCoords && <span className="text-meta text-[var(--text-muted)]">(not on the map)</span>}
      </span>
      <span className="flex shrink-0 items-center gap-2">
        <a
          href={googleMapsPlaceUrl(place)}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(e) => e.stopPropagation()}
          className={LINK}
          title="Open in Google Maps"
          aria-label="Open in Google Maps"
        >
          <Icon name="map" size={20} />
          {!compact && <span>Maps</span>}
        </a>
        <a
          href={googleMapsDirectionsUrl(place)}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(e) => e.stopPropagation()}
          className={LINK}
          title="Get directions"
          aria-label="Get directions"
        >
          <Icon name="external" size={20} />
          {!compact && <span>Directions</span>}
        </a>
      </span>
    </span>
  )
}
