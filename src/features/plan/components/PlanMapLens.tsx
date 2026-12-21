import { useEffect, useMemo, useState } from 'react'
import { MapContainer, TileLayer, Marker, Popup, useMap } from 'react-leaflet'
import type { LatLngBoundsExpression, LatLngTuple } from 'leaflet'
import { Button, EmptyState, Skeleton } from '../../../components/ui'
import { ErrorState } from '../../../components/ui/illustrations'
import { usePlaces, type Place } from '../../../lib/queries/usePlaces'
import { useSections } from '../../../lib/queries/usePlanning'
import { PlacePicker } from '../../places'
import { ensureLeafletDefaultIcon, emojiDivIcon } from '../../places/lib/leafletSetup'
import { colorForDayIndex } from '../../places/lib/mapMarkers'
import { placesWithoutCoordinates } from '../../places/lib/unpinnedPlaces'
import { placeDate } from '../../../lib/tripWindow'
import { diffDays } from '../../../lib/time'
import { CATEGORY_CONFIG } from '../../timeline/lib/categoryConfig'
import type { PlanItem } from '../lib/planItems'
import { selectMapItems } from '../lib/questionsModel'
import type { Trip } from '../../../types'

ensureLeafletDefaultIcon()

/** Day index within the trip (0 = the first day), from the two calendar dates. */
function dayIndexFor(dateStr: string, tripStartDateStr: string): number {
  return diffDays(tripStartDateStr, dateStr) ?? 0
}

/** Pins for days outside the trip are one muted grey, not a day colour (no clamping to Day 1). */
const OUTSIDE_PIN_COLOR = '#6b7280'

/**
 * Fits the view to the pins. It runs in an effect (never during render) and only when the SET of pins changes: `boundsKey` is the pin ids and places,
 * so opening or closing an item sheet (which re-renders the lens) no longer throws away the person's own pan and zoom.
 */
function FitBounds({ bounds, boundsKey }: { bounds: LatLngBoundsExpression | null; boundsKey: string }) {
  const map = useMap()
  useEffect(() => {
    if (bounds) map.fitBounds(bounds, { padding: [32, 32], maxZoom: 16 })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- refit only when the pins change, not when the bounds array is rebuilt
  }, [boundsKey, map])
  return null
}

interface UnpinnedPlacesSectionProps {
  places: Place[]
  onFix: (place: Place) => void
}

/**
 * Compact, collapsed-by-default disclosure for places that exist on the
 * trip but have no coordinates (see unpinnedPlaces.ts) — the only surface
 * left after TripMapTab's removal that surfaces this gap and offers a fix
 * path. Sits below the map (or below the "no pins yet" empty state) rather
 * than blocking either, since it's a secondary, non-blocking affordance.
 */
function UnpinnedPlacesSection({ places, onFix }: UnpinnedPlacesSectionProps) {
  const [expanded, setExpanded] = useState(false)
  if (places.length === 0) return null

  return (
    <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--surface-raised)] overflow-hidden">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full items-center justify-between gap-2 px-4 py-2.5 text-left text-sm font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-sunken)] transition-colors"
        aria-expanded={expanded}
      >
        <span>
          📍 {places.length} {places.length === 1 ? 'place' : 'places'} {places.length === 1 ? "isn't" : "aren't"} on
          the map yet
        </span>
        <span aria-hidden="true" className="shrink-0 text-[var(--text-muted)]">
          {expanded ? '▲' : '▼'}
        </span>
      </button>
      {expanded && (
        <ul className="space-y-1.5 border-t border-[var(--border-subtle)] p-3">
          {places.map((place) => (
            <li key={place.id}>
              <button
                type="button"
                onClick={() => onFix(place)}
                className="flex w-full items-center justify-between gap-2 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-page)] px-3 py-2 text-left text-sm hover:border-accent-400 transition-colors"
              >
                <span className="truncate">{place.name}</span>
                <span className="shrink-0 text-xs font-medium text-accent-700 dark:text-accent-400">
                  Fix location
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export interface PlanMapLensProps {
  trip: Trip
  items: PlanItem[]
  /** Fixing an unpinned place updates the `places` row, which only organisers may do. */
  isOrganizer?: boolean
  onOpenItem: (item: PlanItem) => void
}

/**
 * Map lens (plan §2): the same PlanItem[] as day-colored pins — decided
 * and booked items render solid, proposals render hollow/pulsing to read
 * as "not settled yet". Tapping a pin opens the same PlanItemSheet used
 * everywhere else, via `onOpenItem`.
 */
export function PlanMapLens({ trip, items, isOrganizer = false, onOpenItem }: PlanMapLensProps) {
  const placesQuery = usePlaces(trip.id)
  const { data: places, isLoading: placesLoading, isError: placesError } = placesQuery
  const placesById = useMemo(() => new Map((places || []).map((p) => [p.id, p])), [places])
  const { data: sections } = useSections(trip.id)
  // Options that lost a decided question are not pins any more (the Days lens drops them too).
  const mapItems = useMemo(() => selectMapItems(items, new Set((sections || []).filter((s) => s.status === 'completed').map((s) => s.id))), [items, sections])

  const pins = useMemo(() => {
    return mapItems
      .filter((item) => item.placeId)
      .map((item) => ({ item, place: placesById.get(item.placeId!) }))
      .filter((x): x is { item: PlanItem; place: NonNullable<typeof x.place> } => !!x.place && x.place.lat != null && x.place.lng != null)
      .map(({ item, place }) => {
        const where = item.date ? placeDate(item.date, trip.start_date, trip.end_date).place : 'during'
        const outside = where === 'before' || where === 'way_before' ? 'Before the trip' : where === 'after' || where === 'way_after' ? 'After the trip' : null
        const color = outside ? OUTSIDE_PIN_COLOR : colorForDayIndex(item.date ? dayIndexFor(item.date, trip.start_date) : 0)
        const emoji = item.category ? CATEGORY_CONFIG[item.category as keyof typeof CATEGORY_CONFIG]?.emoji ?? '📍' : '📍'
        const isSolid = item.stage === 'decided' || item.stage === 'booked'
        return { item, place, color, emoji, isSolid, outside }
      })
  }, [mapItems, placesById, trip.start_date, trip.end_date])

  const points: LatLngTuple[] = useMemo(() => pins.map((p) => [p.place.lat!, p.place.lng!] as LatLngTuple), [pins])
  const bounds: LatLngBoundsExpression | null = points.length > 0 ? points : null
  const boundsKey = useMemo(() => pins.map((p) => `${p.item.id}@${p.place.lat},${p.place.lng}`).join('|'), [pins])

  // Places on this trip with no lat/lng (name-only PlacePicker entries, or
  // an unresolved link paste) — they can never render as pins. Any
  // organiser can fix one via the same PlacePicker used to create it
  // (existingPlace mode). That updates the `places` row, which row-level
  // security allows organisers only, so members are not offered it (a member's
  // own just-me item cannot repoint to a fixed place without that update).
  const unpinnedPlaces = useMemo(() => (isOrganizer ? placesWithoutCoordinates(places) : []), [places, isOrganizer])
  const [fixPlace, setFixPlace] = useState<Place | null>(null)

  // Loading gate (UPGRADE_MASTER_PLAN.md audit item 3): without this, "no
  // pinned places yet" briefly flashed while places was still in flight.
  if (placesLoading) {
    return <Skeleton variant="card" height={420} />
  }

  if (placesError) {
    return (
      <EmptyState
        icon={<ErrorState className="w-24 h-24 text-danger-500" />}
        title="Couldn't load the map"
        description="Something went wrong loading this trip's places. Check your connection and try again."
        action={
          <Button variant="primary" onClick={() => placesQuery.refetch()}>
            Retry
          </Button>
        }
      />
    )
  }

  if (pins.length === 0) {
    return (
      <div className="space-y-3">
        <EmptyState
          icon="🗺️"
          title="No pinned places yet"
          description="Attach a place to a plan item and it'll show up here as a pin."
        />
        <UnpinnedPlacesSection places={unpinnedPlaces} onFix={setFixPlace} />
        {fixPlace && (
          <PlacePicker
            isOpen={!!fixPlace}
            onClose={() => setFixPlace(null)}
            tripId={trip.id}
            title={`Pin "${fixPlace.name}"`}
            existingPlace={fixPlace}
            onPicked={() => setFixPlace(null)}
          />
        )}
      </div>
    )
  }

  return (
    <div className="space-y-3">
      <div className="relative overflow-hidden rounded-[var(--radius-lg)] border border-[var(--border-subtle)]" style={{ height: 'min(70vh, 560px)' }}>
        <MapContainer center={points[0]} zoom={13} style={{ height: '100%', width: '100%' }} scrollWheelZoom>
          <TileLayer
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          />
          <FitBounds bounds={bounds} boundsKey={boundsKey} />
          {pins.map(({ item, place, color, emoji, isSolid, outside }) => (
            <Marker
              key={item.id}
              position={[place.lat!, place.lng!]}
              icon={emojiDivIcon(emoji, color, { size: isSolid ? 30 : 24, ring: isSolid })}
              eventHandlers={{ click: () => onOpenItem(item) }}
            >
              <Popup>
                <span className={isSolid ? '' : 'italic'}>
                  {item.title}
                  {!isSolid && ' (proposed)'}
                </span>
                {outside && <span className="block text-xs text-[var(--text-muted)]">{outside}</span>}
              </Popup>
            </Marker>
          ))}
        </MapContainer>
      </div>
      <UnpinnedPlacesSection places={unpinnedPlaces} onFix={setFixPlace} />
      {fixPlace && (
        <PlacePicker
          isOpen={!!fixPlace}
          onClose={() => setFixPlace(null)}
          tripId={trip.id}
          title={`Pin "${fixPlace.name}"`}
          existingPlace={fixPlace}
          onPicked={() => setFixPlace(null)}
        />
      )}
    </div>
  )
}
