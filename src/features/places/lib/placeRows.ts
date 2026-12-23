/** The `places` row each of the picker's three ways of naming a place writes. */
import { withScheme } from '../../../lib/externalLink'

export function placeFromLink(link: { name?: string | null; lat: number | null; lng: number | null }, typed: string) {
  // "maps.app.goo.gl/x" is stored with its scheme, so it can be opened; the name is what was typed.
  const url = withScheme(typed)
  return { name: link.name || typed.trim(), lat: link.lat, lng: link.lng, google_maps_link: url, google_place_url: url, address: null, source: 'link_parse' as const }
}

export function placeFromSearch(result: { name: string; lat: number | null; lng: number | null; address: string | null }) {
  return { name: result.name, lat: result.lat, lng: result.lng, address: result.address, google_maps_link: null, google_place_url: null, source: 'manual' as const }
}

export function placeFromName(name: string) {
  return { name, lat: null, lng: null, address: null, google_maps_link: null, google_place_url: null, source: 'manual' as const }
}
