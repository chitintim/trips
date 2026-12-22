/**
 * Central Leaflet bootstrap: bundles the CSS locally (no CDN — CSP/offline
 * per workstream spec) and works around Leaflet's well-known "broken
 * default icon" issue under bundlers (Vite/webpack rewrite the image URLs
 * baked into leaflet's CSS/JS, so the default L.Icon can't find its PNGs
 * unless we re-point it at bundled asset URLs).
 *
 * In practice this app uses divIcon circle markers everywhere (see
 * mapMarkers.ts) so the default icon is rarely instantiated,
 * but any library-internal fallback (e.g. a Marker without an explicit
 * icon prop) will use this fixed default instead of rendering broken
 * image icons.
 */
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import markerIcon2x from 'leaflet/dist/images/marker-icon-2x.png'
import markerIcon from 'leaflet/dist/images/marker-icon.png'
import markerShadow from 'leaflet/dist/images/marker-shadow.png'

let patched = false

export function ensureLeafletDefaultIcon() {
  if (patched) return
  patched = true
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  delete (L.Icon.Default.prototype as any)._getIconUrl
  L.Icon.Default.mergeOptions({
    iconRetinaUrl: markerIcon2x,
    iconUrl: markerIcon,
    shadowUrl: markerShadow,
  })
}

/**
 * A pin: a drawn icon in a circle of the day's colour, inside a 44px square that takes the tap. `svg` is the markup of one of the app's icons
 * (useIconMarkup). A hollow pin (white with a coloured ring) is something not settled yet.
 */
export function iconDivIcon(svg: string, color: string, opts?: { size?: number; hollow?: boolean; ink?: string }): L.DivIcon {
  const size = opts?.size ?? 32
  const look = opts?.hollow ? `background:white;color:${color};border:3px solid ${color};` : `background:${color};color:${opts?.ink ?? 'white'};border:2px solid white;`
  return L.divIcon({
    className: 'trips-pin',
    html: `<div style="width:44px;height:44px;display:flex;align-items:center;justify-content:center"><div style="box-sizing:border-box;width:${size}px;height:${size}px;border-radius:50%;display:flex;align-items:center;justify-content:center;box-shadow:0 1px 4px rgba(0,0,0,0.45);${look}">${svg}</div></div>`,
    iconSize: [44, 44],
    iconAnchor: [22, 22],
    popupAnchor: [0, -size / 2],
  })
}
