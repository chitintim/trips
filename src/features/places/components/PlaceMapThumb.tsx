import { MapContainer, TileLayer, Marker } from 'react-leaflet'
import { ensureLeafletDefaultIcon, iconDivIcon } from '../lib/leafletSetup'
import { DAY_COLORS } from '../lib/mapMarkers'
import { useIconMarkup } from '../lib/useIconMarkup'

ensureLeafletDefaultIcon()

export interface PlaceMapThumbProps {
  lat: number
  lng: number
  color?: string
  className?: string
  height?: number
  zoom?: number
}

const PIN = ['pin'] as const

/**
 * A small, still map of one place, shown inside a sheet or a card. Nothing on it can be dragged, zoomed or tapped. `isolate` keeps Leaflet's
 * own stacking (up to 1000) inside this box, so it never covers a sticky bar.
 */
export function PlaceMapThumb({ lat, lng, color = DAY_COLORS[0], className = '', height = 120, zoom = 15 }: PlaceMapThumbProps) {
  const { templates, markup } = useIconMarkup(PIN)
  return (
    <div className={`relative isolate z-0 overflow-hidden rounded-control ${className}`} style={{ height }} aria-hidden="true">
      {templates}
      <MapContainer
        center={[lat, lng]}
        zoom={zoom}
        style={{ height: '100%', width: '100%' }}
        zoomControl={false}
        dragging={false}
        scrollWheelZoom={false}
        doubleClickZoom={false}
        touchZoom={false}
        boxZoom={false}
        keyboard={false}
        attributionControl={false}
      >
        <TileLayer url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
        {markup && <Marker position={[lat, lng]} icon={iconDivIcon(markup.pin, color)} interactive={false} keyboard={false} />}
      </MapContainer>
    </div>
  )
}
