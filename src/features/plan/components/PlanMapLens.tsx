import { datesUndecided } from '../../../lib/tripDates'
import { loadView } from '../../../lib/queries/loadView'
import { useEffect, useMemo, useState } from 'react'
import { readableTitle } from '../../../lib/readableTitle'
import { MapContainer, TileLayer, Marker, Popup, useMap } from 'react-leaflet'
import type { LatLngBoundsExpression, LatLngTuple } from 'leaflet'
import { Banner, Button, Card, Disclosure, EmptyState, Icon, Row, Skeleton } from '../../../components/ui'
import { usePlaces, type Place } from '../../../lib/queries/usePlaces'
import { useSections } from '../../../lib/queries/usePlanning'
import { PlacePicker } from '../../places'
import { ensureLeafletDefaultIcon, iconDivIcon } from '../../places/lib/leafletSetup'
import { colorForDayIndex, OUTSIDE_PIN_COLOR } from '../../places/lib/mapMarkers'
import { useIconMarkup } from '../../places/lib/useIconMarkup'
import { placesWithoutCoordinates } from '../../places/lib/unpinnedPlaces'
import { placeDate } from '../../../lib/tripWindow'
import { diffDays, formatDay } from '../../../lib/time'
import { CATEGORY_CONFIG } from '../../timeline/lib/categoryConfig'
import type { PlanItem } from '../lib/planItems'
import { selectMapItems } from '../lib/questionsModel'
import type { Trip } from '../../../types'

ensureLeafletDefaultIcon()

/** Day index within the trip (0 = the first day), from the two calendar dates. */
function dayIndexFor(dateStr: string, tripStartDateStr: string): number {
  return diffDays(tripStartDateStr, dateStr) ?? 0
}

const PIN_ICONS = [...new Set([...Object.values(CATEGORY_CONFIG).map((c) => c.icon), 'pin' as const])]

/**
 * Leaflet's own controls and popup, in the app's colours and at a thumb's size. The `!` is needed because Leaflet's stylesheet loads with this
 * lazy chunk, after the app's.
 */
const MAP_LOOK = [
  '[&_.leaflet-control-zoom_a]:!h-11 [&_.leaflet-control-zoom_a]:!w-11 [&_.leaflet-control-zoom_a]:!leading-[2.75rem]',
  '[&_.leaflet-control-zoom_a]:!bg-[var(--surface-sheet)] [&_.leaflet-control-zoom_a]:!text-[var(--text-primary)] [&_.leaflet-control-zoom_a]:!border-[var(--border-subtle)]',
  '[&_.leaflet-popup-content-wrapper]:!bg-[var(--surface-sheet)] [&_.leaflet-popup-content-wrapper]:!text-[var(--text-primary)] [&_.leaflet-popup-tip]:!bg-[var(--surface-sheet)]',
  '[&_.leaflet-popup-content]:!mr-12 [&_.leaflet-popup-content]:!text-meta',
  '[&_a.leaflet-popup-close-button]:!h-11 [&_a.leaflet-popup-close-button]:!w-11 [&_a.leaflet-popup-close-button]:!leading-[2.75rem] [&_a.leaflet-popup-close-button]:!text-[var(--text-secondary)]',
  '[&_.leaflet-control-attribution]:!bg-[var(--surface-raised)] [&_.leaflet-control-attribution]:!text-[var(--text-muted)] [&_.leaflet-control-attribution_a]:!text-[var(--text-action)]',
].join(' ')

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

/** Places that have no pin (unpinnedPlaces.ts), closed until asked for, each with a way to fix it. */
function UnpinnedPlacesSection({ places, onFix }: { places: Place[]; onFix: (place: Place) => void }) {
  if (places.length === 0) return null
  return (
    <Card noPadding>
      <Disclosure title={places.length === 1 ? '1 place isn’t on the map' : `${places.length} places aren’t on the map`}>
        <div className="border-t border-[var(--border-subtle)]">
          {places.map((place) => (
            <Row key={place.id} title={place.name} meta="Fix location" aria-haspopup="dialog" onClick={() => onFix(place)} />
          ))}
        </div>
      </Disclosure>
    </Card>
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
  const { data: places, isLoading: placesLoading } = placesQuery
  const placesFailed = loadView(placesQuery) === 'failed'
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
        const where = item.date && !datesUndecided(trip) ? placeDate(item.date, trip.start_date, trip.end_date).place : 'during'
        const outside = where === 'before' || where === 'way_before' ? 'Before the trip' : where === 'after' || where === 'way_after' ? 'After the trip' : null
        const color = outside ? OUTSIDE_PIN_COLOR : colorForDayIndex(item.date ? dayIndexFor(item.date, trip.start_date) : 0)
        const icon = (item.category && CATEGORY_CONFIG[item.category as keyof typeof CATEGORY_CONFIG]?.icon) || 'pin'
        const isSolid = item.stage === 'decided' || item.stage === 'booked'
        return { item, place, color, icon, isSolid, outside }
      })
      .sort((a, b) => `${a.item.date ?? '9999'} ${a.item.startTime ?? ''}`.localeCompare(`${b.item.date ?? '9999'} ${b.item.startTime ?? ''}`))
  }, [mapItems, placesById, trip])

  const points: LatLngTuple[] = useMemo(() => pins.map((p) => [p.place.lat!, p.place.lng!] as LatLngTuple), [pins])
  const bounds: LatLngBoundsExpression | null = points.length > 0 ? points : null
  const boundsKey = useMemo(() => pins.map((p) => `${p.item.id}@${p.place.lat},${p.place.lng}`).join('|'), [pins])

  const { templates, markup } = useIconMarkup(PIN_ICONS)
  // A map picture that did not arrive is said on the map; "Try again" asks for all of them once more.
  const [tilesFailed, setTilesFailed] = useState(false)
  const [tileAttempt, setTileAttempt] = useState(0)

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

  if (placesFailed) {
    return (
      <Banner
        tone="danger"
        role="alert"
        title="Couldn't load the map"
        action={
          <Button variant="secondary" onClick={() => placesQuery.refetch()}>
            Try again
          </Button>
        }
      >
        Check your connection.
      </Banner>
    )
  }

  const fixer = fixPlace && (
    <PlacePicker
      isOpen
      onClose={() => setFixPlace(null)}
      tripId={trip.id}
      title={`Pin "${fixPlace.name}"`}
      existingPlace={fixPlace}
      onPicked={() => setFixPlace(null)}
    />
  )

  if (pins.length === 0) {
    return (
      <div className="space-y-4">
        <EmptyState title="No places on the map yet." description="Give something on the plan a place and it shows here." />
        <UnpinnedPlacesSection places={unpinnedPlaces} onFix={setFixPlace} />
        {fixer}
      </div>
    )
  }

  return (
    <div className="space-y-4">
      {templates}
      <div className={`relative isolate z-0 overflow-hidden rounded-card ${MAP_LOOK}`} style={{ height: 'min(70vh, 560px)' }}>
        {/* Leaflet stacks its layers up to 1000: held in a layer of their own, so the notice below sits over them. */}
        <div className="relative z-0 h-full">
          <MapContainer center={points[0]} zoom={13} style={{ height: '100%', width: '100%' }} scrollWheelZoom>
            <TileLayer
              key={tileAttempt}
              attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
              url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
              eventHandlers={{ tileerror: () => setTilesFailed(true) }}
            />
            <FitBounds bounds={bounds} boundsKey={boundsKey} />
            {markup &&
              pins.map(({ item, place, color, icon, isSolid, outside }) => (
                <Marker
                  key={item.id}
                  position={[place.lat!, place.lng!]}
                  icon={iconDivIcon(markup[icon], color, { size: isSolid ? 32 : 28, hollow: !isSolid })}
                  title={readableTitle(item.title).text}
                  eventHandlers={{ click: () => onOpenItem(item) }}
                >
                  <Popup>
                    {readableTitle(item.title).text}
                    {!isSolid && ' (proposed)'}
                    {outside && <span className="block text-[var(--text-muted)]">{outside}</span>}
                  </Popup>
                </Marker>
              ))}
          </MapContainer>
        </div>
        {tilesFailed && (
          <div className="absolute left-16 right-2 top-2 z-10">
            <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-card bg-[var(--surface-sheet)] px-4 py-2 shadow-float">
              <p className="min-w-0 text-body text-[var(--text-primary)]">The map pictures didn’t load.</p>
              <Button
                variant="quiet"
                size="sm"
                onClick={() => {
                  setTilesFailed(false)
                  setTileAttempt((n) => n + 1)
                }}
              >
                Try again
              </Button>
            </div>
          </div>
        )}
      </div>
      {/* Everything pinned, in words: it is all there when the map's pictures are not, and a pin need not be found to open it. */}
      <Card noPadding data-testid="map-list">
        {pins.map(({ item, place, icon, isSolid, outside }) => (
          <Row
            key={item.id}
            leading={<Icon name={icon} size={20} />}
            title={readableTitle(item.title).text}
            meta={[outside, item.date ? formatDay(item.date) : 'No day yet', place.name, isSolid ? null : 'Proposed'].filter(Boolean).join(' · ')}
            aria-haspopup="dialog"
            onClick={() => onOpenItem(item)}
          />
        ))}
      </Card>
      <UnpinnedPlacesSection places={unpinnedPlaces} onFix={setFixPlace} />
      {fixer}
    </div>
  )
}
