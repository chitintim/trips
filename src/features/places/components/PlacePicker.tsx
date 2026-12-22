import { withScheme } from '../../../lib/externalLink'
import { useEffect, useRef, useState } from 'react'
import { Modal, Button, Input, SegmentedControl, Skeleton, Banner, Card, Row } from '../../../components/ui'
import { useCreatePlace, useUpdatePlace } from '../../../lib/queries'
import { parseGoogleMapsLink } from '../../../lib/places/parseGoogleMapsLink'
import { searchPlace, type GeocodeResult } from '../../../lib/places/geocode'
import type { Tables } from '../../../types/database.types'

export interface PlacePickerProps {
  isOpen: boolean
  onClose: () => void
  tripId: string
  /** Called with the created/updated place once the user picks/confirms one. */
  onPicked: (place: Tables<'places'>) => void
  title?: string
  /**
   * When provided, the picker updates this existing place's coordinates
   * instead of creating a new place row, so re-picking a name-only place
   * doesn't create a duplicate. Originally wired for the legacy
   * TripMapTab's "places with no coordinates" geocode-fix list (removed as
   * unreachable dead code, UPGRADE_MASTER_PLAN.md audit item 7); now used
   * by the Plan Map lens's "N places aren't on the map yet" section
   * (PlanMapLens.tsx's UnpinnedPlacesSection) for the same fix-up flow.
   */
  existingPlace?: Tables<'places'>
}

type Mode = 'link' | 'search' | 'manual'

const SEARCH_DEBOUNCE_MS = 400

/**
 * Sheet for attaching a place to any entity (option, timeline event,
 * expense). Three ways in:
 *  - Paste a Google Maps link (live parse feedback, handles short links by
 *    asking for the expanded URL)
 *  - Search by name (Nominatim, debounced)
 *  - Manual name-only fallback (no coordinates — attaches fine, just
 *    without a map pin)
 * Ends by creating (or, with `existingPlace`, updating — see its doc)
 * a row and returning it via onPicked.
 */
export function PlacePicker({ isOpen, onClose, tripId, onPicked, title = 'Add a place', existingPlace }: PlacePickerProps) {
  const [mode, setMode] = useState<Mode>('link')
  const [linkValue, setLinkValue] = useState('')
  const [searchValue, setSearchValue] = useState('')
  const [manualName, setManualName] = useState(existingPlace?.name ?? '')
  const [searchResults, setSearchResults] = useState<GeocodeResult[]>([])
  const [searching, setSearching] = useState(false)
  const [searched, setSearched] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const createPlace = useCreatePlace(tripId)
  const updatePlace = useUpdatePlace(tripId)

  const linkResult = linkValue.trim() ? parseGoogleMapsLink(linkValue) : null

  // Reset local state whenever the sheet is (re)opened for a fresh pick.
  useEffect(() => {
    if (isOpen) {
      setMode(existingPlace ? 'search' : 'link')
      setLinkValue('')
      setSearchValue(existingPlace?.name ?? '')
      setManualName(existingPlace?.name ?? '')
      setSearchResults([])
      setSearched(false)
      setError(null)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen])

  useEffect(() => {
    if (mode !== 'search') return
    if (debounceRef.current) clearTimeout(debounceRef.current)
    const query = searchValue.trim()
    if (!query) {
      setSearchResults([])
      setSearched(false)
      return
    }
    setSearching(true)
    debounceRef.current = setTimeout(async () => {
      const results = await searchPlace(query)
      setSearchResults(results)
      setSearching(false)
      setSearched(true)
    }, SEARCH_DEBOUNCE_MS)
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current)
    }
  }, [searchValue, mode])

  async function createAndPick(input: Omit<Tables<'places'>, 'id' | 'created_at' | 'trip_id'>) {
    setSubmitting(true)
    setError(null)
    try {
      if (existingPlace) {
        await updatePlace.mutateAsync({ id: existingPlace.id, update: input })
        onPicked({ ...existingPlace, ...input })
      } else {
        const place = await createPlace.mutateAsync(input)
        onPicked(place)
      }
      onClose()
    } catch {
      setError("Couldn't save this place. Please try again.")
    } finally {
      setSubmitting(false)
    }
  }

  async function handleUseLink() {
    if (!linkResult || linkResult.needsResolution) return
    await createAndPick({
      name: linkResult.name || linkValue.trim(),
      lat: linkResult.lat,
      lng: linkResult.lng,
      google_maps_link: withScheme(linkValue),
      google_place_url: withScheme(linkValue),
      address: null,
      source: 'link_parse',
    })
  }

  async function handlePickSearchResult(result: GeocodeResult) {
    await createAndPick({
      name: result.name,
      lat: result.lat,
      lng: result.lng,
      address: result.address,
      google_maps_link: null,
      google_place_url: null,
      source: 'manual',
    })
  }

  async function handleManualSubmit() {
    const name = manualName.trim()
    if (!name) return
    await createAndPick({
      name,
      lat: null,
      lng: null,
      address: null,
      google_maps_link: null,
      google_place_url: null,
      source: 'manual',
    })
  }

  const linkMissing = !linkResult
    ? { text: 'Paste a Google Maps link.', field: 'place-link' }
    : linkResult.needsResolution
      ? { text: 'Paste the full link from your browser.', field: 'place-link' }
      : null

  return (
    // one-primary: the three ways in are never on screen together
    <Modal isOpen={isOpen} onClose={onClose} title={title} size="md">
      <div className="space-y-4">
        <SegmentedControl
          fullWidth
          value={mode}
          onChange={setMode}
          options={[
            { value: 'link', label: 'Paste a link' },
            { value: 'search', label: 'Search' },
            { value: 'manual', label: 'Name only' },
          ]}
        />

        {mode === 'link' && (
          <div className="space-y-4">
            <Input
              id="place-link"
              label="Google Maps link"
              placeholder="https://maps.app.goo.gl/..."
              value={linkValue}
              onChange={(e) => setLinkValue(e.target.value)}
              autoFocus
            />
            {linkResult && linkValue.trim() && (
              <Banner tone={linkResult.needsResolution ? 'warn' : linkResult.lat != null ? 'success' : 'neutral'} role="status">
                {linkResult.needsResolution ? (
                  <p>{linkResult.reason}</p>
                ) : linkResult.lat != null ? (
                  <p>
                    Found <strong>{linkResult.name || 'this place'}</strong> at {linkResult.lat.toFixed(5)}, {linkResult.lng!.toFixed(5)}
                  </p>
                ) : linkResult.name ? (
                  <p>
                    Found the name <strong>{linkResult.name}</strong> but no coordinates. We'll save it and you can pin it later, or search for it
                    instead.
                  </p>
                ) : (
                  <p>{linkResult.reason}</p>
                )}
              </Banner>
            )}
            <Button variant="primary" fullWidth missing={linkMissing} isLoading={submitting} onClick={handleUseLink}>
              Use this place
            </Button>
          </div>
        )}

        {mode === 'search' && (
          <div className="space-y-4">
            <Input
              label="Place or business name"
              placeholder="e.g. Tsukiji Outer Market"
              value={searchValue}
              onChange={(e) => setSearchValue(e.target.value)}
              autoFocus
            />
            {searching && <Skeleton variant="list" lines={3} />}
            {!searching && searched && searchResults.length === 0 && (
              <p className="text-body text-[var(--text-muted)]">No matches. Try another spelling, or use "Name only".</p>
            )}
            {!searching && searchResults.length > 0 && (
              <Card noPadding>
                {searchResults.map((result, i) => (
                  <Row
                    key={`${result.lat}-${result.lng}-${i}`}
                    title={result.name}
                    meta={result.address}
                    disabled={submitting}
                    onClick={() => handlePickSearchResult(result)}
                  />
                ))}
              </Card>
            )}
          </div>
        )}

        {mode === 'manual' && (
          <div className="space-y-4">
            <Input
              id="place-name"
              label="Place name"
              placeholder="e.g. Grandma's chalet"
              value={manualName}
              onChange={(e) => setManualName(e.target.value)}
              helperText='No pin on the map. For a pin, use "Search".'
              autoFocus
            />
            <Button
              variant="primary"
              fullWidth
              missing={manualName.trim() ? null : { text: 'Give the place a name.', field: 'place-name' }}
              isLoading={submitting}
              onClick={handleManualSubmit}
            >
              Save name-only place
            </Button>
          </div>
        )}

        {error && <Banner tone="danger" role="alert">{error}</Banner>}
      </div>
    </Modal>
  )
}
